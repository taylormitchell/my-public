// Builds the app on a Mac: the Rust core as an xcframework and the Xcode project, then the app for the simulator or a phone. The app signs with its own token once set (`token.ts`), else the shared key written to `app/Generated/Secrets.swift`.
// bun run sim       build and run in the ori-sim simulator (ORI_SIM names another), booting it if needed and leaving it running
// ios:test           build the app and the UI tests for the simulator; `test/run.ts` runs the suites
// bun run device    build, install and launch on the connected iPhone (sign in to Xcode with an Apple ID first)
// bun run testflight check that a Release build draws a page in the simulator, then archive and upload to TestFlight with the App Store Connect API key in the secrets store (ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8, APPLE_TEAM_ID)
// --release          with `test`, build the app optimized, as TestFlight's is; some bugs exist only there
// --no-share         leave out the share extension, the Today widget and their App Group (until the group is assigned in the developer portal)
// --no-core          reuse build/OriCore.xcframework and the engine's generated Swift instead of building the Rust core, as in a Tide fork whose copied sources look changed to Cargo
import { $ } from "bun"
import { useSimulator } from "@my/libraries/ios-simulator"

const target = process.argv[2]
if (!["sim", "test", "device", "testflight"].includes(target)) throw new Error("usage: bun build.ts sim|test|device|testflight")

const here = import.meta.dir
const bundleId = "org.taylormitchell.ori"

// One static library holds Tide and Ori's Rust engine (`../../core/ori-ffi`, which `core/` depends on), so the app links one copy of Rust's standard library. The engine's Swift bindings come from a host build, since `core/`'s release profile strips the metadata UniFFI reads.
async function core() {
  const targets = ["aarch64-apple-ios", "aarch64-apple-ios-sim"]
  await $`rustup target add ${targets}`.quiet()
  for (const t of targets) await $`cargo build --release --target ${t}`.cwd(`${here}/core`)
  const engine = `${here}/../../core`
  await $`cargo build --release -p ori-ffi`.cwd(engine)
  const bindings = `${here}/build/bindings`
  await $`rm -rf ${bindings} ${here}/build/core-headers`
  await $`cargo run --release -q -p ori-ffi --bin uniffi-bindgen -- generate --library target/release/libori_ffi.dylib --language swift --out-dir ${bindings}`.cwd(engine)
  await $`mkdir -p app/Engine && cp ${bindings}/ori_ffi.swift app/Engine/ && mkdir -p build/core-headers && cp core/include/* ${bindings}/ori_ffiFFI.h build/core-headers/`.cwd(here)
  await $`rm -rf build/OriCore.xcframework`.cwd(here)
  const libraries = targets.flatMap((t) => ["-library", `core/target/${t}/release/libori_core.a`, "-headers", "build/core-headers"])
  await $`xcodebuild -create-xcframework ${libraries} -output build/OriCore.xcframework`.cwd(here).quiet()
}

// The shared R2 key, which the app signs with until it has its own token (SyncToken.swift); remove with tools/ori/todos/take-the-shared-r2-key-out-of-the-ios-app.
async function secrets() {
  const file = process.env.MY_SECRETS_FILE || `${process.env.HOME}/my/tools/secrets/data/secrets.json.gpg`
  const all = await $`gpg --decrypt --quiet ${file}`.quiet().json()
  const [account, key, secret] = [all.CF_ACCOUNT_ID, all.R2_ACCESS_KEY_ID, all.R2_SECRET_ACCESS_KEY]
  const swift = `enum Secrets {\n    static let r2AccountId = ${JSON.stringify(account)}\n    static let r2AccessKeyId = ${JSON.stringify(key)}\n    static let r2SecretAccessKey = ${JSON.stringify(secret)}\n}\n`
  await $`mkdir -p app/Generated`.cwd(here)
  await Bun.write(`${here}/app/Generated/Secrets.swift`, swift)
  return all
}

// The personal team of the Apple ID signed in to Xcode, from its Apple Development certificate.
async function team() {
  const subject = await $`security find-certificate -c "Apple Development" -p | openssl x509 -noout -subject`.quiet().text().catch(() => "")
  const id = subject.match(/OU\s*=\s*([A-Z0-9]{10})/)?.[1]
  if (!id) throw new Error("No Apple Development certificate: sign in to Xcode (Settings > Accounts) with your Apple ID and create one")
  return id
}

if (process.argv.includes("--no-core")) {
  if (!(await Bun.file(`${here}/build/OriCore.xcframework/Info.plist`).exists()) || !(await Bun.file(`${here}/app/Engine/ori_ffi.swift`).exists())) throw new Error("--no-core needs build/OriCore.xcframework and app/Engine/ori_ffi.swift: copy them from ~/my/tools/ori/src/ios")
} else {
  await core()
}
// An optimized build has faults a Debug one does not (swiftlang/swift#94708 left every page blank), so nothing is uploaded until one draws a page. Before `xcodegen`, since this check generates the project without a team.
if (target === "testflight") {
  // The check's test host serves a scratch workspace with the Node build of the engine.
  await $`bun ${here}/../../core/scripts/build-node.ts`
  await $`bun ${here}/test/run.ts OriFlows --test testPageLoads --release --no-core`
}
const all = await secrets()
const teamId = target === "device" ? await team() : target === "testflight" ? all.APPLE_TEAM_ID : ""
if (target === "testflight" && !teamId) throw new Error("APPLE_TEAM_ID is missing from the secrets store")
// --no-share leaves out the share extension, the widget and the App Group, for a build whose export cannot sign the group yet (it needs assigning in the developer portal, IOS.md).
const share = !process.argv.includes("--no-share")
let spec = "project.yml"
if (!share) {
  const project = Bun.YAML.parse(await Bun.file(`${here}/app/project.yml`).text()) as any
  delete project.targets.OriShare
  delete project.targets.OriWidget
  delete project.targets.Ori.entitlements
  project.targets.Ori.dependencies = project.targets.Ori.dependencies.filter((d: any) => d.target !== "OriShare" && d.target !== "OriWidget")
  spec = "project.noshare.json"
  await Bun.write(`${here}/app/${spec}`, JSON.stringify(project, null, 2))
}
await $`xcodegen generate --quiet --spec ${spec}`.cwd(`${here}/app`).env({ ...process.env, ORI_TEAM: teamId })

const derived = `${here}/build/derived`
const swiftWorkaround = `${here}/../../../libraries/swift-compiler-workaround.xcconfig`
if (target === "sim") {
  await $`xcodebuild -project Ori.xcodeproj -scheme Ori -xcconfig ${swiftWorkaround} -configuration Debug -sdk iphonesimulator -destination generic/platform=iOS\ Simulator -derivedDataPath ${derived} ARCHS=arm64 build`.cwd(`${here}/app`).quiet()
  const app = `${derived}/Build/Products/Debug-iphonesimulator/Ori.app`
  const simulator = (await useSimulator("ori", { name: process.env.ORI_SIM, boot: true, keep: true })).name
  await $`xcrun simctl install ${simulator} ${app}`
  await $`xcrun simctl launch ${simulator} ${bundleId}`
} else if (target === "test") {
  await $`xcodebuild -project Ori.xcodeproj -scheme Ori -xcconfig ${swiftWorkaround} -configuration ${process.argv.includes("--release") ? "Release" : "Debug"} -destination ${"platform=iOS Simulator,name=" + (await useSimulator("ori", { name: process.env.ORI_SIM })).name} -derivedDataPath ${derived} ARCHS=arm64 build-for-testing`.cwd(`${here}/app`).quiet()
} else if (target === "testflight") {
  const keyFile = `${here}/build/asc-key.p8`
  await Bun.write(keyFile, all.ASC_KEY_P8)
  await $`chmod 600 ${keyFile}`
  const auth = ["-allowProvisioningUpdates", "-authenticationKeyPath", keyFile, "-authenticationKeyID", all.ASC_KEY_ID, "-authenticationKeyIssuerID", all.ASC_ISSUER_ID]
  const archive = `${here}/build/Ori.xcarchive`
  const options = `${here}/build/ExportOptions.plist`
  await Bun.write(options, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>upload</string>
<key>teamID</key><string>${teamId}</string>
<key>signingStyle</key><string>automatic</string>
</dict></plist>
`)
  // The archive is built unsigned and the export signs it with Apple's cloud-managed distribution certificate through the API key, so no keychain is needed (this works over ssh).
  // Each upload needs a new build number; the time to the minute always grows.
  const buildNumber = new Date().toISOString().replace(/\D/g, "").slice(0, 12)
  try {
    await $`rm -rf ${archive} ${here}/build/export`
    await $`xcodebuild -project Ori.xcodeproj -scheme Ori -xcconfig ${swiftWorkaround} -configuration Release -destination generic/platform=iOS -archivePath ${archive} ${auth} CURRENT_PROJECT_VERSION=${buildNumber} CODE_SIGNING_ALLOWED=NO archive`.cwd(`${here}/app`).quiet()
    // The export keeps only the entitlements the archived binaries are signed with, so they get an ad-hoc signature carrying the App Group; the profiles that allow it need the group assigned to all three App IDs in the developer portal.
    const app = `${archive}/Products/Applications/Ori.app`
    if (share) {
      await $`codesign --force --sign - --entitlements OriShare.entitlements ${app}/PlugIns/OriShare.appex`.cwd(`${here}/app`).quiet()
      await $`codesign --force --sign - --entitlements OriWidget.entitlements ${app}/PlugIns/OriWidget.appex`.cwd(`${here}/app`).quiet()
      await $`codesign --force --sign - --entitlements Ori.entitlements ${app}`.cwd(`${here}/app`).quiet()
    }
    // Packaging runs rsync from PATH, and Homebrew's rsync rejects the options Apple's takes.
    await $`xcodebuild -exportArchive -archivePath ${archive} -exportOptionsPlist ${options} -exportPath ${here}/build/export ${auth}`.cwd(`${here}/app`).env({ ...process.env, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" })
    console.log(`Uploaded build ${buildNumber}; it shows in TestFlight after Apple processes it, usually 5 to 15 minutes`)
  } finally {
    await $`rm -f ${keyFile}`
  }
} else {
  const devices = JSON.parse(await $`xcrun devicectl list devices --json-output /dev/stdout`.quiet().text().then((t) => t.slice(t.indexOf("{"))))
  const phone = devices.result.devices.find((d: any) => d.hardwareProperties?.platform === "iOS" && d.connectionProperties?.tunnelState !== "unavailable")
  if (!phone) throw new Error("No iPhone connected: plug it in, trust this Mac and turn on Developer Mode")
  // Building for this phone, not a generic device, registers it with the team so the profile covers it.
  await $`xcodebuild -project Ori.xcodeproj -scheme Ori -xcconfig ${swiftWorkaround} -configuration Release -destination id=${phone.hardwareProperties.udid} -derivedDataPath ${derived} -allowProvisioningUpdates -allowProvisioningDeviceRegistration build`.cwd(`${here}/app`).quiet()
  const app = `${derived}/Build/Products/Release-iphoneos/Ori.app`
  await $`xcrun devicectl device install app --device ${phone.identifier} ${app}`
  await $`xcrun devicectl device process launch --device ${phone.identifier} ${bundleId}`
}
