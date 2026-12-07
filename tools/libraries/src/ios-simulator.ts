import { $ } from "bun"

type Device = { udid: string; name: string; state: string; isAvailable: boolean }

async function devices(): Promise<Device[]> {
  const listing = await $`xcrun simctl list devices --json`.quiet().json()
  return Object.values<Device[]>(listing.devices).flat()
}

/**
 * The simulator an iOS script uses: `name` if given (a device name or UDID, from the tool's `<TOOL>_SIM` variable), else the tool's own `<tool>-sim`, created as an iPhone 17 Pro on the newest iOS runtime when missing.
 * With `boot`, it is booted when it is not already, and the script shuts it down again when it exits, fails or is interrupted, unless it was already booted by someone else or `keep` says to leave it running.
 * Runs on one named device must not overlap: the first one to finish shuts it down.
 */
export async function useSimulator(tool: string, { name, boot = false, keep = false }: { name?: string; boot?: boolean; keep?: boolean } = {}) {
  const wanted = name || `${tool}-sim`
  let device = (await devices()).find((d) => d.isAvailable && (d.name === wanted || d.udid === wanted))
  if (!device) {
    if (name) throw new Error(`no simulator named ${name}`)
    const runtimes = (await $`xcrun simctl list runtimes --json`.quiet().json()).runtimes as { identifier: string; version: string; isAvailable: boolean }[]
    const newest = runtimes.filter((r) => r.isAvailable && r.identifier.includes(".iOS-")).sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }))[0]
    if (!newest) throw new Error("no iOS simulator runtime is installed")
    await $`xcrun simctl create ${wanted} com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro ${newest.identifier}`.quiet()
    device = (await devices()).find((d) => d.name === wanted)!
  }
  if (boot && device.state !== "Booted") {
    await $`xcrun simctl boot ${device.udid}`.quiet()
    if (!keep) {
      const shutdown = () => Bun.spawnSync(["xcrun", "simctl", "shutdown", device.udid])
      process.on("exit", shutdown)
      for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit(1))
    }
  }
  if (boot) await $`xcrun simctl bootstatus ${device.udid} -b`.quiet()
  return { name: device.name, udid: device.udid }
}
