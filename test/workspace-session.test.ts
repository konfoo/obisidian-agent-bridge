import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { AgentConnection, type AgentHandlers } from "../src/acp/connection";
import { ChatController, type ChatControllerOptions, type ChatSnapshot } from "../src/chat/controller";
import { AgentTask } from "../src/tasks/task";
import { textOf } from "../src/session/state";

const FAKE_AGENT = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures", "fake-agent.mjs");

type SentMessage = {
  method?: string;
  params?: {
    cwd?: string;
    additionalDirectories?: string[];
    systemPrompt?: { mode?: string; content?: { type?: string; text?: string }[] };
    prompt?: { type?: string; resource?: { uri?: string } }[];
  };
};

function createHarness(agentArgs: string[] = [], options: Partial<ChatControllerOptions> = {}) {
  const sent: SentMessage[] = [];
  const controller = new ChatController({
    cwd: "/work/scratch",
    vaultRoot: "/vault",
    additionalDirectories: ["/vault"],
    systemPrompt: "Keep intermediates in the working folder.",
    ...options,
    createAgent: (handlers: AgentHandlers) =>
      new AgentConnection(
        { command: process.execPath, args: [FAKE_AGENT, ...agentArgs], env: process.env },
        {
          ...handlers,
          onRawMessage: (direction, message) => {
            if (direction === "sent") sent.push(message as SentMessage);
          },
        },
        { name: "agent-bridge-test", version: "0.0.0" },
      ),
  });
  return { controller, sent };
}

const isIdle = (snapshot: ChatSnapshot | undefined) => snapshot?.session?.foreground === "idle";

async function waitFor<T>(read: () => T, done: (value: T) => boolean, timeoutMs = 8000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error(`Timed out; last value: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe("workspace scope over ACP", () => {
  it("sends the working folder, vault additional directory, and appended system prompt", async () => {
    const { controller, sent } = createHarness();
    try {
      await controller.start();
      const request = sent.find((message) => message.method === "session/new");
      expect(request?.params?.cwd).toBe("/work/scratch");
      expect(request?.params?.additionalDirectories).toEqual(["/vault"]);
      expect(request?.params?.systemPrompt).toEqual({
        mode: "append",
        content: [{ type: "text", text: "Keep intermediates in the working folder." }],
      });
    } finally {
      controller.dispose();
    }
  });

  it("does not duplicate the vault when the vault is the working folder", async () => {
    const { controller, sent } = createHarness([], {
      cwd: "/vault",
      vaultRoot: "/vault",
      additionalDirectories: [],
    });
    try {
      await controller.start();
      const request = sent.find((message) => message.method === "session/new");
      expect(request?.params?.cwd).toBe("/vault");
      expect(request?.params?.additionalDirectories).toBeUndefined();
    } finally {
      controller.dispose();
    }
  });

  it("resends the scope when a session is restored or forked", async () => {
    const { controller, sent } = createHarness();
    try {
      await controller.start();
      await controller.send("first");
      await waitFor(() => controller.current, isIdle);
      await controller.newSession();
      expect(await controller.restoreSession("s1", "/work/scratch")).toBe(true);
      expect(await controller.forkSession({ sessionId: "s1", cwd: "/work/scratch" })).toBe(true);

      const setupRequests = sent.filter(
        (message) => message.method === "session/new" || message.method === "session/resume" || message.method === "session/fork",
      );
      expect(setupRequests.some((message) => message.method === "session/resume")).toBe(true);
      expect(setupRequests.some((message) => message.method === "session/fork")).toBe(true);
      for (const request of setupRequests) {
        expect(request.params?.additionalDirectories).toEqual(["/vault"]);
        expect(request.params?.systemPrompt?.mode).toBe("append");
        expect(request.params?.systemPrompt?.content?.[0]?.text).toBe("Keep intermediates in the working folder.");
      }
    } finally {
      controller.dispose();
    }
  });

  it("omits fields that the agent does not advertise", async () => {
    const { controller, sent } = createHarness(["--no-additional-directories", "--no-system-prompt"]);
    try {
      await controller.start();
      const request = sent.find((message) => message.method === "session/new");
      expect(request?.params?.cwd).toBe("/work/scratch");
      expect(request?.params?.additionalDirectories).toBeUndefined();
      expect(request?.params?.systemPrompt).toBeUndefined();
    } finally {
      controller.dispose();
    }
  });
});

describe("task workspace scope and note paths", () => {
  it("uses the configured folder and keeps its task-level scope", async () => {
    const { controller, sent } = createHarness([], {
      cwd: "/work/scratch",
      vaultRoot: "/vault",
      additionalDirectories: ["/vault"],
    });
    try {
      const task = new AgentTask("scoped", { prompt: "hello", presentation: "on-demand" }, controller);
      await task.start();
      const result = await task.result;
      expect(result.status).toBe("completed");
      const request = sent.find((message) => message.method === "session/new");
      expect(request?.params?.cwd).toBe("/work/scratch");
      expect(request?.params?.additionalDirectories).toEqual(["/vault"]);
    } finally {
      controller.dispose();
    }
  });

  it("embeds a hosting note with its absolute vault path and leaves the prompt text unchanged", async () => {
    const { controller, sent } = createHarness();
    try {
      const prompt = "probe-resources [[Other]]";
      const task = new AgentTask("hosting", {
        prompt,
        presentation: "on-demand",
        context: { path: "Folder/Project.md", text: "Hosting body" },
      }, controller);
      await task.start();
      const result = await task.result;
      expect(result.text).toBe(`resources:1;text:${prompt}`);
      const promptRequest = sent.find((message) => message.method === "session/prompt");
      const resource = promptRequest?.params?.prompt?.find((block) => block.type === "resource");
      expect(resource?.resource?.uri).toMatch(/^file:\/\/\/vault\/Folder\/Project\.md$/);
      const user = controller.current.session?.entities.find(
        (entity) => entity.kind === "message" && entity.type === "user_message",
      );
      if (user?.kind === "message") expect(textOf(user.content)).toBe(prompt);
    } finally {
      controller.dispose();
    }
  });
});
