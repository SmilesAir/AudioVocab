import type { Picture } from "../db";

export function PhotoCard({ image }: { image: Picture }) {
  return (
    <figure>
      <img src={image.url} alt="" crossOrigin="anonymous" />
      <figcaption>
        <a href={image.pageUrl} target="_blank" rel="noreferrer">
          {image.author}
        </a>
        {image.license && `, ${image.license}`}, Wikimedia Commons
      </figcaption>
    </figure>
  );
}
