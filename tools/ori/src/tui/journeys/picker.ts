import type { JourneySession } from "./harness";

export async function waitForPickerOption(
  session: JourneySession,
  prompt: string,
  query: string,
  option: string,
): Promise<void> {
  const selected = option.startsWith("▍ ") ? option : `▍ ${option}`;
  try {
    await session.screen.waitUntil(({ text, frame }) =>
      frame.cursor !== null
      && text.includes(`${prompt}${query}`)
      && text.includes(selected),
    { timeoutMs: 10_000 });
  } catch (error) {
    throw new Error(`Timed out waiting for ${prompt}${query} selecting ${selected}\n${await session.screen.text()}`, { cause: error });
  }
}
