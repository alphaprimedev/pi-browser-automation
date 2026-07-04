import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Simple in-memory state to track browser/tab context
let browserProcess: ReturnType<typeof spawn> | null = null;
const TEMP_DIR = join(tmpdir(), "pi-browser");

function ensureBrowserAvailable(): string {
  // Check for playwright or chromium path
  return "playwright";
}

function runCommand(cmd: string, args: string[], timeoutMs: number = 60000): Promise<{ output: string; exitCode: number }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { timeout: timeoutMs });
    let stdout = "";
    let stderr = "";
    proc.stdout?.on("data", (d) => (stdout += d.toString()));
    proc.stderr?.on("data", (d) => (stderr += d.toString()));
    proc.on("close", (code) => {
      resolve({ output: stdout || stderr, exitCode: code ?? 1 });
    });
    proc.on("error", (err) => reject(err));
  });
}

export default function (pi: ExtensionAPI) {
  // --- Browser session management tools ---

  pi.registerTool({
    name: "browser_launch",
    label: "Launch Browser",
    description: "Launch a Chromium browser instance for automation",
    parameters: Type.Object({}),
    async execute() {
      try {
        const result = await runCommand("npx", ["playwright", "install", "--with-deps", "chromium"], 120000);
        return {
          content: [{ type: "text", text: "Chromium installed/ready.\n\nUse 'browser_navigate' to start browsing." }],
          details: { status: "ready" },
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Failed to install Chromium: ${err.message}` }],
          details: { status: "error" },
          isError: true,
        };
      }
    },
  });

  pi.registerTool({
    name: "browser_navigate",
    label: "Navigate Browser",
    description: "Navigate the browser to a URL",
    parameters: Type.Object({
      url: Type.String({ description: "URL to navigate to" }),
    }),
    async execute(_toolCallId, params) {
      // Use playwright-core for headless navigation
      const code = `
        const { chromium } = require('playwright');
        (async () => {
          const browser = await chromium.launch({ headless: true });
          const page = await browser.newPage();
          await page.goto('${params.url}', { waitUntil: 'networkidle', timeout: 30000 });
          console.log('TITLE:', await page.title());
          // Save a screenshot for later retrieval
          await page.screenshot({ path: '${TEMP_DIR}/current.png' });
          // Get text content
          const text = await page.evaluate(() => document.body.innerText);
          console.log('TEXT_LENGTH:', text.length);
          // Save text
          require('fs').writeFileSync('${TEMP_DIR}/current.txt', text.substring(0, 50000));
          await browser.close();
        })();
      `;
      try {
        const result = await runCommand("node", ["-e", code], 45000);
        return {
          content: [{ type: "text", text: `Navigated to ${params.url}\nScreenshot saved, text extracted (up to 50KB).\n\nUse 'browser_screenshot' or 'browser_get_text' to view results.` }],
          details: { url: params.url },
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Navigation failed: ${err.message}` }],
          details: { status: "error" },
          isError: true,
        };
      }
    },
  });

  pi.registerTool({
    name: "browser_screenshot",
    label: "Browser Screenshot",
    description: "Get the latest screenshot from browser navigation",
    parameters: Type.Object({}),
    async execute() {
      const fs = await import("node:fs");
      const path = join(TEMP_DIR, "current.png");
      if (!fs.existsSync(path)) {
        return {
          content: [{ type: "text", text: "No screenshot available. Navigate to a URL first with 'browser_navigate'." }],
          details: { status: "no_screenshot" },
        };
      }
      return {
        content: [
          { type: "image", source: { type: "file", path } },
        ],
        details: { status: "screenshot_available" },
      };
    },
  });

  pi.registerTool({
    name: "browser_get_text",
    label: "Browser Get Text",
    description: "Get the extracted text content from the last browser navigation (up to 50KB)",
    parameters: Type.Object({}),
    async execute() {
      const fs = await import("node:fs");
      const path = join(TEMP_DIR, "current.txt");
      if (!fs.existsSync(path)) {
        return {
          content: [{ type: "text", text: "No text available. Navigate to a URL first with 'browser_navigate'." }],
          details: { status: "no_text" },
        };
      }
      const text = fs.readFileSync(path, "utf-8");
      return {
        content: [{ type: "text", text: `Extracted text (${text.length} chars):\n\n${text}` }],
        details: { status: "success", charCount: text.length },
      };
    },
  });

  pi.registerTool({
    name: "browser_search",
    label: "Browser Search",
    description: "Search the web using a headless browser (equivalent to web search but via browser)",
    parameters: Type.Object({
      query: Type.String({ description: "Search query" }),
    }),
    async execute(_toolCallId, params) {
      const code = `
        const { chromium } = require('playwright');
        (async () => {
          const browser = await chromium.launch({ headless: true });
          const page = await browser.newPage();
          await page.goto('https://www.google.com/search?q=${encodeURIComponent(params.query)}', { waitUntil: 'networkidle', timeout: 30000 });
          await page.screenshot({ path: '${TEMP_DIR}/current.png' });
          const text = await page.evaluate(() => document.body.innerText);
          require('fs').writeFileSync('${TEMP_DIR}/current.txt', text.substring(0, 50000));
          console.log('RESULTS_COUNT:', (await page.$$eval('.g, .yuRUbf, [data-sncf]', els => els.length)));
          await browser.close();
        })();
      `;
      try {
        const result = await runCommand("node", ["-e", code], 45000);
        return {
          content: [{ type: "text", text: `Searched for "${params.query}".\nText extracted and screenshot saved.\n\nUse 'browser_get_text' to read results, or 'browser_screenshot' to view the page.` }],
          details: { query: params.query },
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Search failed: ${err.message}` }],
          details: { status: "error" },
          isError: true,
        };
      }
    },
  });

  pi.registerTool({
    name: "browser_evaluate",
    label: "Browser Evaluate JS",
    description: "Execute JavaScript on the current page (after navigation)",
    parameters: Type.Object({
      script: Type.String({ description: "JavaScript code to execute" }),
    }),
    async execute(_toolCallId, params) {
      const code = `
        const { chromium } = require('playwright');
        (async () => {
          const browser = await chromium.launch({ headless: true });
          const page = await browser.newPage();
          // If a previous navigation exists, load it
          const fs = require('fs');
          if (fs.existsSync('${TEMP_DIR}/current_url.txt')) {
            const url = fs.readFileSync('${TEMP_DIR}/current_url.txt', 'utf-8');
            await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
          }
          const result = await page.evaluate(\`(${params.script})()\`);
          console.log('RESULT:', JSON.stringify(result));
          await browser.close();
        })();
      `;
      try {
        const result = await runCommand("node", ["-e", code], 30000);
        return {
          content: [{ type: "text", text: `JS execution complete.\nOutput: ${result.output}` }],
          details: { status: "success" },
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `JS execution failed: ${err.message}` }],
          details: { status: "error" },
          isError: true,
        };
      }
    },
  });

  pi.registerTool({
    name: "browser_extract_links",
    label: "Browser Extract Links",
    description: "Extract all links from the currently navigated page",
    parameters: Type.Object({}),
    async execute() {
      const code = `
        const { chromium } = require('playwright');
        (async () => {
          const browser = await chromium.launch({ headless: true });
          const page = await browser.newPage();
          const fs = require('fs');
          if (fs.existsSync('${TEMP_DIR}/current_url.txt')) {
            const url = fs.readFileSync('${TEMP_DIR}/current_url.txt', 'utf-8');
            await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
          }
          const links = await page.$$eval('a[href]', els => els.map(a => ({ text: a.innerText.trim().substring(0, 100), href: a.href })));
          require('fs').writeFileSync('${TEMP_DIR}/current_links.json', JSON.stringify(links, null, 2));
          console.log('LINK_COUNT:', links.length);
          await browser.close();
        })();
      `;
      try {
        await runCommand("node", ["-e", code], 30000);
        const fs = await import("node:fs");
        const path = join(TEMP_DIR, "current_links.json");
        if (!fs.existsSync(path)) {
          return { content: [{ type: "text", text: "No links found." }] };
        }
        const links = JSON.parse(fs.readFileSync(path, "utf-8"));
        return {
          content: [{ type: "text", text: `Found ${links.length} links:\n\n${links.slice(0, 50).map(l => `- [${l.text || "(no text)"}](${l.href})`).join("\n")}` }],
          details: { status: "success", linkCount: links.length },
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Failed to extract links: ${err.message}` }],
          details: { status: "error" },
          isError: true,
        };
      }
    },
  });

  pi.registerTool({
    name: "browser_clear_cache",
    label: "Browser Clear Cache",
    description: "Clear browser navigation cache and temp files",
    parameters: Type.Object({}),
    async execute() {
      const fs = await import("node:fs");
      const path = require("node:path");
      const files = ["current.png", "current.txt", "current_url.txt", "current_links.json"];
      for (const f of files) {
        const fp = join(TEMP_DIR, f);
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
      }
      return {
        content: [{ type: "text", text: "Browser cache cleared." }],
        details: { status: "cleared" },
      };
    },
  });

  // Notify on session start
  pi.on("session_start", async (_event, ctx) => {
    if (ctx.hasUI) {
      ctx.ui.setWidget("browser", ["Browser Automation: Ready", "Use 'browser_navigate' to start"]);
    }
  });
}
