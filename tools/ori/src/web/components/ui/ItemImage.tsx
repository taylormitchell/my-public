import { useState, type ImgHTMLAttributes } from "react";
import { fileUrl, imageUrl } from "../../lib/markdown";

const RESIZABLE = /\.(png|jpe?g|webp|avif)$/i;
const WIDTHS = [320, 640, 960, 1440, 2048];

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "srcSet"> & { path: string; remote: string | null };

/**
 * The picture an image file or a link to a Dropbox image shows. A remote one is asked for at the widths
 * the screen can use, and falls back to the original when a resized copy will not load.
 */
export function ItemImage({ path, remote, sizes, ...rest }: Props) {
  const [failed, setFailed] = useState<string | null>(null);
  if (remote === null) return <img src={imageUrl(path)} {...rest} />;
  const url = fileUrl(path);
  const resized = failed !== url && RESIZABLE.test(remote);
  return (
    <img
      src={resized ? `${url}?width=960` : url}
      srcSet={resized ? WIDTHS.map((width) => `${url}?width=${width} ${width}w`).join(", ") : undefined}
      sizes={sizes}
      onError={() => setFailed(url)}
      {...rest}
    />
  );
}
