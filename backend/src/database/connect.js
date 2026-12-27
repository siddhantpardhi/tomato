import { setTimeout as sleep } from "node:timers/promises";

const MAX_TRIES = 5;
const RETRY_INTERVAL = 3000;

export const connectTo = async (name, check) => {
    for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
        try {
            await check();
            console.log(`${name} connected`);
            return;
        } catch (error) {
            console.error(`Try ${attempt} of ${MAX_TRIES} to reach ${name} failed: ${error.message || error.code}`);
            if (attempt < MAX_TRIES) await sleep(RETRY_INTERVAL);
        }
    }
    process.exit(1);
};
