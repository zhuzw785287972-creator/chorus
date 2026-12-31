import type { Capture } from "@t3tools/contracts/collaboration";
import { useGT } from "gt-react";

export function CheckResults({ checks }: { checks: Capture["checks"] }) {
  const gt = useGT();
  return (
    <>
      {checks.map((check) => (
        <details key={check.argv.join(" ")} open={check.exit !== 0}>
          <summary className="cursor-pointer text-foreground">
            {check.argv.join(" ")} ·{" "}
            {check.exit === null ? gt`No valid exit code` : gt`Exit code ${{ code: check.exit }}`}
          </summary>
          <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap">{check.output}</pre>
        </details>
      ))}
    </>
  );
}
