import type { AgentSessionLike } from "../pi-types";

// Pi 1.7's interactive built-ins aren't exported by the SDK. Pivot handles
// its five composer commands itself; a registered extension may supply one
// of the other interactive names in a role-bound session.
export const composerCommands = new Set(["compact", "copy", "name", "reload", "session"]);
const interactiveOnly = new Set(["settings", "model", "tree", "thinking", "scoped-models", "export", "import", "share", "bug", "changelog", "hotkeys", "fork", "clone", "trust", "login", "logout", "new", "resume", "quit"]);

type ExtensionCommand = NonNullable<ReturnType<AgentSessionLike["extensionRunner"]["getCommand"]>>;

export function resolveChildCommand(text: string, inner: AgentSessionLike, expected?: string): ExtensionCommand | undefined {
  const name = /^\/([^\s]+)/u.exec(text)?.[1];
  if (!name) return;
  if (composerCommands.has(name)) throw Error(`/${name} cannot be sent as a child prompt`);
  const command = inner.extensionRunner.getCommand(name);
  if (command) return command;
  if (expected || interactiveOnly.has(name) || name.startsWith("skill:")) {
    throw Error(`/${name} is not available in this child session`);
  }
}

export async function runChildCommand(inner: AgentSessionLike, command: ExtensionCommand, text: string) {
  // Like the SDK dispatcher, consume the slash, name and one separator;
  // any further whitespace belongs to the extension's argument string.
  const args = text.slice(command.invocationName.length + 2);
  // pi.sendUserMessage is fire-and-forget to an extension. During its async
  // input preflight waitForIdle() can still report idle. Join those sends
  // before releasing this FIFO slot, including when the handler throws.
  const send = inner.sendUserMessage;
  const pending = new Set<Promise<void>>();
  let sendError: { cause: unknown } | undefined;
  inner.sendUserMessage = function (...args) {
    const result = send.apply(this, args);
    const observed = result.catch(cause => { sendError ??= { cause }; }).finally(() => pending.delete(observed));
    pending.add(observed);
    return result;
  };
  try {
    await command.handler(args, inner.extensionRunner.createCommandContext());
  } finally {
    try {
      do {
        await Promise.all(pending);
        await inner.waitForIdle();
      } while (pending.size);
    } finally {
      inner.sendUserMessage = send;
    }
  }
  if (sendError) throw sendError.cause;
}
