import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

/**
 * The one seam between the pipeline and an LLM. Providers return
 * schema-valid JSON or throw; they never see the database or the file.
 */
export interface ExtractionProvider {
  name: string;
  model: string;
  generate<T>(request: { system: string; prompt: string; schema: z.ZodType<T>; signal?: AbortSignal }): Promise<T>;
}

/** `retryable` failures (network, rate limits, 5xx, malformed output) are retried by the job queue. */
export class ProviderError extends Error {
  retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.retryable = retryable;
  }
}

function parseOutput<T>(schema: z.ZodType<T>, json: unknown): T {
  const result = schema.safeParse(json);
  if (!result.success) throw new ProviderError(`Model output failed schema validation: ${result.error.issues[0]?.message}`, true);
  return result.data;
}

/**
 * Local models through Ollama. Document content never leaves the machine.
 * Output is constrained by the JSON schema (`format`), then validated again.
 */
export function ollamaProvider(model: string, baseUrl = "http://127.0.0.1:11434"): ExtractionProvider {
  return {
    name: "ollama",
    model,
    async generate({ system, prompt, schema, signal }) {
      let response: Response;
      try {
        response = await fetch(`${baseUrl}/api/chat`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal,
          body: JSON.stringify({
            model,
            stream: false,
            think: false,
            format: z.toJSONSchema(schema),
            options: { temperature: 0 },
            messages: [
              { role: "system", content: system },
              { role: "user", content: prompt },
            ],
          }),
        });
      } catch (error) {
        throw new ProviderError(`Ollama unreachable: ${(error as Error).message}`, true);
      }
      if (!response.ok) throw new ProviderError(`Ollama HTTP ${response.status}`, response.status >= 500 || response.status === 429);
      const body = (await response.json()) as { message?: { content?: string }; done_reason?: string };
      if (body.done_reason === "length") throw new ProviderError("Ollama output truncated (context or token limit)", false);
      try {
        return parseOutput(schema, JSON.parse(body.message?.content ?? ""));
      } catch (error) {
        if (error instanceof ProviderError) throw error;
        throw new ProviderError("Ollama returned invalid JSON", true);
      }
    },
  };
}

/**
 * Claude through the official SDK with structured outputs. Server-side
 * fallbacks keep a refused request from failing the job outright; a refusal
 * that survives the fallback chain is reported, not retried.
 */
export function anthropicProvider(model: string): ExtractionProvider {
  const client = new Anthropic({ maxRetries: 2 });
  return {
    name: "anthropic",
    model,
    async generate({ system, prompt, schema, signal }) {
      try {
        const response = await client.beta.messages.parse(
          {
            model,
            max_tokens: 16000,
            betas: ["server-side-fallback-2026-07-01"],
            fallbacks: "default",
            output_config: { format: betaZodOutputFormat(schema), effort: "medium" },
            system,
            messages: [{ role: "user", content: prompt }],
          },
          { signal },
        );
        if (response.stop_reason === "refusal") throw new ProviderError("Claude declined to process the document", false);
        if (response.stop_reason === "max_tokens") throw new ProviderError("Claude output truncated (max_tokens)", false);
        if (!response.parsed_output) throw new ProviderError("Claude returned no parseable output", true);
        return parseOutput(schema, response.parsed_output);
      } catch (error) {
        if (error instanceof ProviderError) throw error;
        if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError)
          throw new ProviderError("Claude API credentials rejected", false);
        if (error instanceof Anthropic.BadRequestError) throw new ProviderError(`Claude rejected the request: ${error.message}`, false);
        if (error instanceof Anthropic.RateLimitError) throw new ProviderError("Claude rate limit", true);
        if (error instanceof Anthropic.APIError) throw new ProviderError(`Claude API error ${error.status}`, true);
        throw new ProviderError(`Claude request failed: ${(error as Error).message}`, true);
      }
    },
  };
}

/** Provider from environment. Returns null when extraction is not configured. */
export function providerFromEnv(env = process.env): ExtractionProvider | null {
  const provider = env.EXTRACTION_PROVIDER;
  if (provider === "ollama") return ollamaProvider(env.OLLAMA_MODEL ?? "qwen3.5:9b", env.OLLAMA_URL);
  if (provider === "anthropic") return anthropicProvider(env.ANTHROPIC_MODEL ?? "claude-opus-5-5");
  return null;
}
