import { GoogleGenAI } from "@google/genai";
import config from "../config.js";

export const gemini = config.geminiApiKey
    ? new GoogleGenAI({ apiKey: config.geminiApiKey, httpOptions: { retryOptions: { attempts: 1 } } })
    : null;
