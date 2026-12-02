declare module "electron" {
  type OpenUrlListener = (event: unknown, url: string) => void
  export const app: {
    on(event: "open-url", listener: OpenUrlListener): void
    off(event: "open-url", listener: OpenUrlListener): void
  }
}
