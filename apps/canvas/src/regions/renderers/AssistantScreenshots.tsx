import { X } from "lucide-react";
import {
  screenshotURL,
  type AssistantScreenshot,
} from "../assistantScreenshots";

export function AssistantScreenshots({
  images,
  remove,
  locked,
}: {
  images: readonly AssistantScreenshot[];
  remove?: (id: string) => void;
  locked?: boolean;
}) {
  if (!images.length) return null;
  return (
    <ul
      className="assistant-screenshots"
      aria-label={remove ? "Screenshots to send" : "Sent screenshots"}
    >
      {images.map((image, index) => (
        <li key={image.id} title={image.name}>
          <img
            src={screenshotURL(image)}
            alt={`Screenshot ${index + 1}: ${image.name}`}
          />
          {remove && (
            <button
              type="button"
              disabled={locked}
              onClick={() => remove(image.id)}
              aria-label={`Remove screenshot ${index + 1}`}
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
