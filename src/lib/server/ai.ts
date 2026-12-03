import { google } from "@ai-sdk/google";
import { generateText } from "ai";
import { withCache } from "@/lib/demo/cache";

const model = google(process.env.GEMINI_MODEL || "gemini-flash-latest");

// key = un nume stabil pentru scenariu, de ex. "analyze:demo-1"
export async function ask(key: string, prompt: string, system?: string) {
  return withCache(key, async () => {
    const { text } = await generateText({ model, system, prompt });
    return { text };
  });
}
