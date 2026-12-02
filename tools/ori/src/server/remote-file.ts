const unavailable = (): never => { throw new Error("Dropbox is unavailable in my-public"); };
export const cacheRemoteFile = async (_path: string): Promise<{ localPath: string; rev: string } | null> => unavailable();
export const readRemoteFile = async (_path: string): Promise<{ bytes: Buffer<ArrayBuffer>; rev: string } | null> => unavailable();
export const addRemoteFile = async (_path: string, _bytes: Uint8Array): Promise<boolean> => unavailable();
export const remoteImageUrl = async (_path: string, _width: number): Promise<string | null> => null;
