import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";

import { decodeJsonReply, fromRunner, generateCollaboration } from "./textGenerationOperations.ts";

const cleanupPromptSentBy = (options?: { readonly enforcesOutputSchema?: boolean }) => {
  let prompt = "";
  const textGeneration = fromRunner(
    "test",
    (request) => {
      prompt = request.prompt;
      return decodeJsonReply(request, "test", '{"transcription":"Hello world."}');
    },
    options,
  );
  return textGeneration
    .generateTranscriptionPostProcessing({
      cwd: "/",
      prompt: "Clean up the transcript.",
      modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
    })
    .pipe(
      Effect.map(() => prompt),
      Effect.runPromise,
    );
};

describe("generateTranscriptionPostProcessing", () => {
  it("asks prompt-only runners for the JSON reply they decode", async () => {
    expect(await cleanupPromptSentBy()).toContain(
      'Return only a JSON object with a single "transcription"',
    );
  });

  it("does not ask for JSON when the runner enforces the output schema", async () => {
    expect(await cleanupPromptSentBy({ enforcesOutputSchema: true })).toBe(
      "Clean up the transcript.",
    );
  });
});

describe("generateCollaboration", () => {
  const input = {
    projectId: ProjectId.make("alpha"),
    cwd: "/",
    prompt: "hello",
    modelSelection: { instanceId: ProviderInstanceId.make("custom"), model: "custom-model" },
    attachments: [
      {
        type: "image" as const,
        id: "test-image",
        name: "test.png",
        sizeBytes: 12,
        mimeType: "image/png",
      },
    ],
  };
  it.effect("rejects image prompts before a text-only runner can silently omit them", () =>
    Effect.gen(function* () {
      let calls = 0;
      const provider = fromRunner("test", () => {
        calls++;
        return Effect.die("unexpected invocation");
      });
      expect(yield* Effect.isFailure(generateCollaboration(provider, input))).toBe(true);
      expect(calls).toBe(0);
    }),
  );
  it.effect("passes the selected instance and images through and decodes structured replies", () =>
    Effect.gen(function* () {
      const provider = fromRunner(
        "test",
        (request) => {
          expect(request.modelSelection).toEqual(input.modelSelection);
          expect(request.attachments).toEqual(input.attachments);
          expect(request.prompt).toContain("invitations");
          return decodeJsonReply(request, "test", '{"reply":"ok","invitations":[]}');
        },
        { supportsChatImages: true },
      );
      expect(yield* generateCollaboration(provider, input)).toEqual({
        reply: "ok",
        invitations: [],
      });
    }),
  );
});
