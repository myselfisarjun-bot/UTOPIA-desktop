import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import logger from './logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Project root is two levels up from backend/utils/tools.js
const projectRoot = path.resolve(__dirname, '../../');
const backendRoot = path.resolve(__dirname, '../');

// Try multiple possible paths for yt-dlp and ffmpeg
const possibleYtDlpPaths = [
    path.join(projectRoot, "tools", "yt-dlp.exe"),
    path.join(projectRoot, "tools", "yt-dlp"),
    path.join(backendRoot, "tools", "yt-dlp.exe"),
    path.join(backendRoot, "tools", "yt-dlp"),
    path.join(process.cwd(), "tools", "yt-dlp.exe"),
    path.join(process.cwd(), "tools", "yt-dlp"),
    "yt-dlp.exe",
    "yt-dlp" // System PATH
];

const possibleFfmpegPaths = [
    path.join(projectRoot, "tools", "ffmpeg.exe"),
    path.join(projectRoot, "tools", "ffmpeg"),
    path.join(backendRoot, "tools", "ffmpeg.exe"),
    path.join(backendRoot, "tools", "ffmpeg"),
    path.join(process.cwd(), "tools", "ffmpeg.exe"),
    path.join(process.cwd(), "tools", "ffmpeg"),
    "ffmpeg.exe",
    "ffmpeg" // System PATH
];

export const getToolPaths = () => {
    let ytDlpPath = "yt-dlp";
    let ffmpegPath = "ffmpeg";

    for (const possiblePath of possibleYtDlpPaths) {
        if (fs.existsSync(possiblePath)) {
            ytDlpPath = possiblePath;
            break;
        }
    }

    for (const possiblePath of possibleFfmpegPaths) {
        if (fs.existsSync(possiblePath)) {
            ffmpegPath = possiblePath;
            break;
        }
    }

    // Log detected paths for debugging
    if (path.isAbsolute(ytDlpPath)) {
        logger.info(`[tools] yt-dlp detected at: ${ytDlpPath}`);
    } else {
        logger.warn('[tools] yt-dlp not found in tools folder, relying on system PATH');
    }

    if (path.isAbsolute(ffmpegPath)) {
        logger.info(`[tools] ffmpeg detected at: ${ffmpegPath}`);
    } else {
        logger.warn('[tools] ffmpeg not found in tools folder, relying on system PATH');
    }

    return { ytDlpPath, ffmpegPath };
};

export const getCookiePath = () => {
    const envCandidates = [
        process.env.YTDLP_COOKIES,
        process.env.YT_DLP_COOKIES,
        process.env.YT_COOKIES,
        process.env.COOKIE_FILE,
        process.env.YT_COOKIES_PATH
    ].filter(Boolean);

    for (const candidate of envCandidates) {
        const resolvedPath = path.resolve(candidate);
        if (fs.existsSync(resolvedPath)) {
            return resolvedPath;
        }
    }

    return null;
};

/**
 * Get yt-dlp arguments for cookies (either from file or from browser)
 * @returns {string[]} Arguments for yt-dlp
 */
export const getCookieArgs = () => {
    const browser = process.env.YT_COOKIES_FROM_BROWSER || process.env.COOKIES_FROM_BROWSER;
    if (browser) {
        return ["--cookies-from-browser", browser];
    }

    const cookiePath = getCookiePath();
    if (cookiePath) {
        return ["--cookies", cookiePath];
    }

    return [];
};

export const getYtDlpJsRuntimeArgs = () => {
    const runtime = process.env.YTDLP_JS_RUNTIME || process.env.YT_DLP_JS_RUNTIME || "node";
    if (!runtime) return [];
    // Prefer node over default deno when available
    return ["--no-js-runtimes", "--js-runtimes", runtime];
};

export const getYtDlpRemoteComponentsArgs = () => {
    const components = process.env.YTDLP_REMOTE_COMPONENTS || process.env.YT_DLP_REMOTE_COMPONENTS;
    if (!components) return [];
    return ["--remote-components", components];
};

export const getYtDlpExtractorArgs = () => {
    const args = process.env.YTDLP_EXTRACTOR_ARGS || process.env.YT_DLP_EXTRACTOR_ARGS;
    if (!args) return [];
    return ["--extractor-args", args];
};


export const isPathReference = (value) => {
    if (typeof value !== "string") return false;
    return path.isAbsolute(value) || value.startsWith(".") || value.includes("/") || value.includes("\\");
};
