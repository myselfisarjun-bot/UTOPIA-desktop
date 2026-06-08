import fs from 'fs';

/**
 * Parses a Netscape cookies.txt file and returns a cookie string
 * suitable for Innertube/youtubei.js
 * @param {string} filePath Path to cookies.txt
 * @returns {string} Cookie string
 */
export const parseCookies = (filePath) => {
    try {
        if (!fs.existsSync(filePath)) return '';
        const content = fs.readFileSync(filePath, 'utf8');
        const lines = content.split('\n');
        const cookies = [];

        for (const line of lines) {
            if (!line.trim() || line.startsWith('#')) continue;
            const parts = line.split('\t');
            if (parts.length < 7) continue;

            const domain = parts[0];
            const name = parts[parts.length - 2];
            const value = parts[parts.length - 1].trim();

            // Only include relevant domains
            if (domain.includes('youtube.com') || domain.includes('google.com')) {
                cookies.push(`${name}=${value}`);
            }
        }

        return cookies.join('; ');
    } catch (e) {
        console.error('Failed to parse cookies:', e.message);
        return '';
    }
};
