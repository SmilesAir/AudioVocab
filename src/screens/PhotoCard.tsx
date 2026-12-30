import type { Picture } from "../db";

export function PhotoCard({ image }: { image: Picture }) {
  return (
    <figure>
      <img src={image.url} alt="" crossOrigin="anonymous" />
      <figcaption>
        Photo by{" "}
        <a href={image.pageUrl} target="_blank" rel="noreferrer">
          {image.photographer}
        </a>{" "}
        on{" "}
        <a href="https://www.pexels.com" target="_blank" rel="noreferrer">
          Pexels
        </a>
      </figcaption>
    </figure>
  );
}
