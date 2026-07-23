import express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import qrcode from "qrcode";
import multer from "multer";

const app = express();
const PORT = 3000;

app.use(express.json({ limit: "16mb" }));

const UPLOADS_DIR = path.join(process.cwd(), "uploads");
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// Multer storage
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
    const uniqueName = `${crypto.randomBytes(4).toString("hex")}_${safeName}`;
    cb(null, uniqueName);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 16 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = [".png", ".jpg", ".jpeg", ".gif", ".webp"];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error("Unsupported format"));
    }
  },
});

// Serve static uploads
app.use("/uploads", express.static(UPLOADS_DIR));

// In-memory Database
interface Page {
  id?: number;
  project_id?: string;
  page_order: number;
  text_content: string;
  background_type: string;
  background_value: string;
  font_color?: string;
  font_family?: string;
  font_size?: number;
}

interface Project {
  id: string;
  title: string;
  created_at: string;
  scanned_at: string | null;
  is_expired: boolean;
  pages: Page[];
}

const dbProjects = new Map<string, Project>();

// Helper DB operations
function createProject(pagesData: any[], title: string = ""): string {
  const id = crypto.randomBytes(4).toString("hex"); // 8 char hex
  const now = new Date().toISOString();
  const pages: Page[] = pagesData.map((p, i) => ({
    id: i + 1,
    project_id: id,
    page_order: i,
    text_content: p.text || "",
    background_type: p.bg_type || "color",
    background_value: p.bg_value || "#ffffff",
    font_color: p.font_color || "#1d1d1f",
    font_family: p.font_family || "sans-serif",
    font_size: typeof p.font_size === "number" ? p.font_size : (parseInt(p.font_size) || 28),
  }));

  const proj: Project = {
    id,
    title,
    created_at: now,
    scanned_at: null,
    is_expired: false,
    pages,
  };

  dbProjects.set(id, proj);
  return id;
}

function getProject(id: string): Project | null {
  return dbProjects.get(id) || null;
}

function markScanned(id: string): boolean {
  const proj = dbProjects.get(id);
  if (!proj) return false;

  if (proj.is_expired || proj.scanned_at !== null) {
    proj.is_expired = true;
    return false; // already scanned or expired
  }

  proj.scanned_at = new Date().toISOString();
  proj.is_expired = true;
  return true; // first scan
}

// Routes
app.get("/", (req, res) => {
  const editorPath = path.join(process.cwd(), "templates", "editor.html");
  if (fs.existsSync(editorPath)) {
    res.sendFile(editorPath);
  } else {
    res.status(404).send("Editor template not found");
  }
});

app.get("/view/:project_id", (req, res) => {
  const proj = getProject(req.params.project_id);
  if (!proj) {
    return res.status(404).send("404 Not Found");
  }

  const isFirst = markScanned(req.params.project_id);
  const viewerPath = path.join(process.cwd(), "templates", "viewer.html");
  if (!fs.existsSync(viewerPath)) {
    return res.status(404).send("Viewer template not found");
  }

  let html = fs.readFileSync(viewerPath, "utf-8");
  // Replace Jinja template variables
  html = html.replace("{{ project | tojson }}", JSON.stringify(proj));
  html = html.replace("{{ is_first | tojson }}", JSON.stringify(isFirst));

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(html);
});

app.post("/api/create", async (req, res) => {
  try {
    const { pages, title } = req.body || {};
    if (!pages || !Array.isArray(pages) || pages.length === 0) {
      return res.status(400).json({ error: "at least one page required" });
    }

    const projectId = createProject(pages, title || "");
    const envPublicUrl = process.env.PUBLIC_URL?.replace(/\/$/, "");
    const host = req.get("host");
    const protocol = req.protocol;
    const baseUrl = envPublicUrl || `${protocol}://${host}`;
    const viewUrl = `${baseUrl}/view/${projectId}`;

    // Generate QR code as PNG buffer
    const buffer = await qrcode.toBuffer(viewUrl, {
      margin: 4,
      scale: 10,
    });
    const qrPngB64 = buffer.toString("base64");

    res.json({
      id: projectId,
      view_url: viewUrl,
      qr_png_b64: qrPngB64,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Internal server error" });
  }
});

app.post("/api/upload", (req, res) => {
  upload.single("file")(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: err.message || "Upload failed" });
    }
    if (!req.file) {
      return res.status(400).json({ error: "no file" });
    }
    res.json({ url: `/uploads/${req.file.filename}` });
  });
});

app.get("/api/project/:project_id", (req, res) => {
  const proj = getProject(req.params.project_id);
  if (!proj) {
    return res.status(404).json({ error: "not found" });
  }
  res.json(proj);
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on http://0.0.0.0:${PORT}`);
});
