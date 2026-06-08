/**
 * Cleanup utilities for the UTOPIA backend
 */
import fs from 'fs';
import path from 'path';
import logger from './utils/logger.js';

const CACHE_DIR = path.resolve('./cache');
const MAX_CACHE_AGE_HOURS = 24;

/**
 * Clean up old player scripts and cached files
 */
export const cleanupPlayerScripts = () => {
    try {
        if (!fs.existsSync(CACHE_DIR)) {
            return;
        }

        const files = fs.readdirSync(CACHE_DIR);
        const now = Date.now();
        const maxAge = MAX_CACHE_AGE_HOURS * 60 * 60 * 1000;
        let cleanedCount = 0;

        for (const file of files) {
            const filePath = path.join(CACHE_DIR, file);
            try {
                const stats = fs.statSync(filePath);
                if (now - stats.mtimeMs > maxAge) {
                    fs.unlinkSync(filePath);
                    cleanedCount++;
                }
            } catch (err) {
                // File may have been deleted already
            }
        }

        if (cleanedCount > 0) {
            logger.info(`Cleaned up ${cleanedCount} old cached files`);
        }
    } catch (error) {
        logger.error('Error during cleanup:', { error: error.message });
    }
};
