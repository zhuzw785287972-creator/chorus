import * as Command from "effect/cli/Command";
import * as Argument from "effect/cli/Argument";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { teamHome } from "../collaboration/mode.ts";
import { operatorCommand } from "../collaboration/team.ts";
import { ThreadUsageError } from "./thread.ts";

// Local operator input only. There is no MCP grant or approval tool.
export const teamCommand = Command.make(
  "team",
  { request: Argument.String("request") },
  ({ request }) =>
    Effect.try({
      try: () => operatorCommand(request, teamHome),
      catch: (cause) => new ThreadUsageError({ detail: String(cause) }),
    }).pipe(Effect.flatMap(Console.log)),
).pipe(
  Command.withDescription("Control a dedicated local team server (experimental)."),
  Command.unlisted,
);
