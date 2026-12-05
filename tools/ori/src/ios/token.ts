// Prints the iPhone's sync token as a QR code and an ori://sync-token link, after checking it can read Tide's prefix in the bucket.
// The token is the R2 API token "ori-iphone" (Object Read & Write on taylors-assets only), revocable on its own in Cloudflare (R2 > Manage API tokens).
// Its token ID, which is also its S3 access key ID, is R2_IPHONE_TOKEN_ID in the secrets store and its S3 secret R2_IPHONE_SECRET_ACCESS_KEY.
// Scan the code with the iPhone's Camera app, or paste the link in Ori > Set Up Sync (Workspace Settings > Sync Token).
import { load } from "@my/secrets"
import { S3Client } from "bun"
import qrcode from "qrcode-terminal"

const secrets = load() as Record<string, string | undefined>
const [account, key, secret] = [secrets.CF_ACCOUNT_ID, secrets.R2_IPHONE_TOKEN_ID, secrets.R2_IPHONE_SECRET_ACCESS_KEY]
if (!account || !key || !secret) throw new Error("CF_ACCOUNT_ID, R2_IPHONE_TOKEN_ID or R2_IPHONE_SECRET_ACCESS_KEY is missing from the secrets store")

const bucket = new S3Client({ accessKeyId: key, secretAccessKey: secret, bucket: "taylors-assets", endpoint: `https://${account}.r2.cloudflarestorage.com` })
await bucket.list({ prefix: "tide/", maxKeys: 1 })

const link = `ori://sync-token?${new URLSearchParams({ account, key, secret })}`
qrcode.generate(link, { small: true })
console.log(link)
