/**
 * pi TTS Extension 🔊
 *
 * Adds text-to-speech capabilities to pi.
 * - `speak` tool: LLM can speak text aloud
 * - `/tts` command: toggle auto-speak, configure voice/rate
 * - Auto-speak mode: reads assistant responses at turn_end
 *
 * macOS only (uses `say`). Extensible to other backends.
 */

import { Type } from "@sinclair/typebox";
import { StringEnum } from "@mariozechner/pi-ai";
import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { Text } from "@mariozechner/pi-tui";
import { exec, execSync, spawn, type ChildProcess } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const SETTINGS_PATH = join(homedir(), ".pi", "tts-settings.json");

interface TTSSettings {
	autoSpeak: boolean;
	voice: string;
	rate: number;
}

function loadSettings(): TTSSettings {
	try {
		return { ...DEFAULT_SETTINGS, ...JSON.parse(readFileSync(SETTINGS_PATH, "utf-8")) };
	} catch {
		return { ...DEFAULT_SETTINGS };
	}
}

function saveSettings(s: TTSSettings) {
	try {
		mkdirSync(join(homedir(), ".pi"), { recursive: true });
		writeFileSync(SETTINGS_PATH, JSON.stringify(s, null, 2) + "\n");
	} catch {}
}

const DEFAULT_SETTINGS: TTSSettings = { autoSpeak: false, voice: "Alex", rate: 175 };

export default function (pi: ExtensionAPI) {
	// --- State (loaded from disk) ---
	const settings = loadSettings();
	let autoSpeak = settings.autoSpeak;
	let voice = settings.voice;
	let rate = settings.rate;
	let currentProcess: ChildProcess | null = null;

	// --- Helpers ---

	function stopSpeaking() {
		speechQueue.length = 0;
		isSpeaking = false;
		if (currentProcess) {
			currentProcess.kill();
			currentProcess = null;
		}
	}

	const speechQueue: string[] = [];
	let isSpeaking = false;

	function cleanText(text: string): string {
		return text
			.replace(/\x1b\[[0-9;]*m/g, "")
			.replace(/```[\s\S]*?```/g, " code block omitted ")
			.replace(/`([^`]+)`/g, "$1")
			.replace(/[#*_~>]/g, "")
			.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1") // markdown links
			.replace(/\n{2,}/g, ". ")
			.replace(/\n/g, " ")
			.trim();
	}

	function processQueue(): void {
		if (isSpeaking || speechQueue.length === 0) return;

		const text = speechQueue.shift()!;
		isSpeaking = true;

		const args = ["-v", voice, "-r", String(rate), text];
		currentProcess = spawn("say", args, { stdio: "ignore" });
		currentProcess.on("close", () => {
			currentProcess = null;
			isSpeaking = false;
			processQueue(); // Next in queue
		});
		currentProcess.on("error", () => {
			currentProcess = null;
			isSpeaking = false;
			processQueue();
		});
	}

	function enqueueSpeech(text: string): void {
		const clean = cleanText(text);
		if (!clean) return;
		speechQueue.push(clean);
		processQueue();
	}

	function sayText(text: string): Promise<void> {
		return new Promise((resolve, reject) => {
			stopSpeaking();
			const clean = cleanText(text);

			if (!clean) {
				resolve();
				return;
			}

			const args = ["-v", voice, "-r", String(rate), clean];
			currentProcess = spawn("say", args, { stdio: "ignore" });
			currentProcess.on("close", () => {
				currentProcess = null;
				resolve();
			});
			currentProcess.on("error", (err) => {
				currentProcess = null;
				reject(err);
			});
		});
	}

	function getAvailableVoices(): string[] {
		try {
			const output = execSync("say -v '?'", { encoding: "utf-8" });
			return output
				.split("\n")
				.filter(Boolean)
				.map((line) => line.split(/\s+/)[0]);
		} catch {
			return [];
		}
	}

	function updateStatus(ctx: { ui: { setStatus: (id: string, text: string | undefined) => void; theme: any } }) {
		if (autoSpeak) {
			ctx.ui.setStatus("tts", ctx.ui.theme.fg("dim", `🔊 TTS: ${voice} @ ${rate}wpm`));
		} else {
			ctx.ui.setStatus("tts", undefined);
		}
		saveSettings({ autoSpeak, voice, rate });
	}

	// --- Restore status on session start ---

	pi.on("session_start", async (_event, ctx) => {
		updateStatus(ctx);
	});

	// --- Tool: speak ---

	pi.registerTool({
		name: "speak",
		label: "Speak",
		description:
			"Speak text aloud using text-to-speech. Use this to read important information, summaries, or results to the user audibly.",
		parameters: Type.Object({
			text: Type.String({ description: "Text to speak aloud" }),
		}),

		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			const { text } = params as { text: string };

			if (signal?.aborted) {
				return { content: [{ type: "text", text: "Cancelled" }] };
			}

			try {
				await sayText(text);
				return {
					content: [{ type: "text", text: `Spoke: "${text.slice(0, 80)}${text.length > 80 ? "..." : ""}"` }],
					details: { voice, rate, length: text.length },
				};
			} catch (err: any) {
				return {
					content: [{ type: "text", text: `TTS error: ${err.message}` }],
					isError: true,
				};
			}
		},

		renderCall(args: any, theme: any) {
			let t = theme.fg("toolTitle", theme.bold("speak "));
			const preview = (args.text || "").slice(0, 60);
			t += theme.fg("muted", `"${preview}${(args.text || "").length > 60 ? "..." : ""}"`);
			return new Text(t, 0, 0);
		},

		renderResult(result: any, _options: any, theme: any) {
			if (result.isError) {
				return new Text(theme.fg("error", result.content?.[0]?.text || "Error"), 0, 0);
			}
			const d = result.details || {};
			let t = theme.fg("success", "🔊 Spoke");
			t += theme.fg("dim", ` (${d.voice || voice}, ${d.length || "?"}ch)`);
			return new Text(t, 0, 0);
		},
	});

	// --- Command: /tts ---

	pi.registerCommand("tts", {
		description: "Toggle TTS or configure: /tts [on|off|voice <name>|rate <n>|voices|stop]",
		handler: async (args, ctx) => {
			const parts = (args || "").trim().split(/\s+/);
			const sub = parts[0]?.toLowerCase();

			if (!sub || sub === "on" || sub === "off" || sub === "toggle") {
				if (sub === "on") autoSpeak = true;
				else if (sub === "off") autoSpeak = false;
				else autoSpeak = !autoSpeak;

				updateStatus(ctx);
				ctx.ui.notify(`TTS auto-speak: ${autoSpeak ? "ON 🔊" : "OFF 🔇"}`, "info");
			} else if (sub === "voice") {
				const newVoice = parts[1];
				if (!newVoice) {
					ctx.ui.notify(`Current voice: ${voice}`, "info");
					return;
				}
				voice = newVoice;
				updateStatus(ctx);
				ctx.ui.notify(`TTS voice set to: ${voice}`, "info");
				// Preview
				sayText(`Hello, I'm ${voice}.`);
			} else if (sub === "rate") {
				const newRate = parseInt(parts[1], 10);
				if (isNaN(newRate) || newRate < 50 || newRate > 500) {
					ctx.ui.notify(`Rate must be 50-500. Current: ${rate}`, "warning");
					return;
				}
				rate = newRate;
				updateStatus(ctx);
				ctx.ui.notify(`TTS rate set to: ${rate} wpm`, "info");
			} else if (sub === "voices") {
				const voices = getAvailableVoices();
				if (voices.length === 0) {
					ctx.ui.notify("No voices found (is `say` available?)", "warning");
				} else {
					const choice = await ctx.ui.select("Available voices:", voices);
					if (choice !== undefined) {
						voice = voices[choice];
						updateStatus(ctx);
						ctx.ui.notify(`Voice set to: ${voice}`, "info");
						sayText(`Hello, I'm ${voice}.`);
					}
				}
			} else if (sub === "stop") {
				stopSpeaking();
				ctx.ui.notify("TTS stopped", "info");
			} else {
				ctx.ui.notify("Usage: /tts [on|off|voice <name>|rate <n>|voices|stop]", "warning");
			}
		},
	});

	// --- Auto-speak on turn_end ---

	pi.on("turn_end", async (event, ctx) => {
		if (!autoSpeak) return;

		const message = event.message;
		if (!message || message.role !== "assistant") return;

		// Extract text content from assistant message
		const textParts = (message.content || [])
			.filter((c: any) => c.type === "text")
			.map((c: any) => c.text)
			.join("\n");

		if (textParts.trim()) {
			enqueueSpeech(textParts); // Queue instead of interrupting
		}
	});

	// --- Cleanup on shutdown ---

	pi.on("session_shutdown", async () => {
		stopSpeaking();
	});

	// --- Keyboard shortcut to toggle ---

	pi.registerShortcut("ctrl+shift+t", {
		description: "Toggle TTS auto-speak",
		handler: async (ctx) => {
			autoSpeak = !autoSpeak;
			updateStatus(ctx);
			ctx.ui.notify(`TTS: ${autoSpeak ? "ON 🔊" : "OFF 🔇"}`, "info");
		},
	});
}
