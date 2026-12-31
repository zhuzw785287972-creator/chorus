import type { CollaborationCommand, CollaborationState } from "@t3tools/contracts/collaboration";

export type Params = {
  readonly accountHome?: boolean;
  readonly environmentId?: string;
  readonly room?: string;
  readonly panel?:
    | "settings"
    | "issues"
    | "pullRequests"
    | "people"
    | "edit"
    | "newAgent"
    | "scope"
    | "tags"
    | "archived"
    | "trash";
  readonly person?: string;
};
export type Conversation = CollaborationState["rooms"][number];
export type Apply = (command: CollaborationCommand) => Promise<boolean>;
