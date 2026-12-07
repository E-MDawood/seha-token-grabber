import type { NextApiRequest, NextApiResponse } from "next";
import fs from "fs";
import path from "path";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res
      .status(405)
      .json({ success: false, error: "Method not allowed" });
  }

  const { projectPath, token } = req.body as {
    projectPath?: string;
    token?: string;
  };

  if (!projectPath || !token) {
    return res
      .status(400)
      .json({ success: false, error: "Missing projectPath or token" });
  }

  const envDir = path.join(projectPath, "environments");
  const envFile = path.join(envDir, ".env.development.local");

  try {
    if (!fs.existsSync(projectPath)) {
      return res.status(400).json({
        success: false,
        error: `Project path not found: ${projectPath}`,
      });
    }

    if (!fs.existsSync(envDir)) {
      fs.mkdirSync(envDir, { recursive: true });
    }

    const tokenLine = `VITE_DEV_TOKEN=${token}`;

    if (fs.existsSync(envFile)) {
      let content = fs.readFileSync(envFile, "utf-8");
      if (/^VITE_DEV_TOKEN=.*/m.test(content)) {
        content = content.replace(/^VITE_DEV_TOKEN=.*/m, tokenLine);
      } else {
        content = tokenLine + "\n" + content;
      }
      fs.writeFileSync(envFile, content, "utf-8");
    } else {
      fs.writeFileSync(envFile, tokenLine + "\n", "utf-8");
    }

    return res.status(200).json({ success: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return res.status(500).json({ success: false, error: message });
  }
}
