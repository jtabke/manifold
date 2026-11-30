/** Prompt attachments are transient, not workspace data. Keep encoded images within the companion's 2 MiB WebSocket limit. */
export const MAX_ASSISTANT_SCREENSHOTS = 3;
const MAX_ENCODED_LENGTH = 512 * 1024;
const MAX_LOCAL_SIZE = 20 * 1024 * 1024;
const IMAGE_EDGE = 2048;
export type AssistantScreenshot = {
  id: string;
  name: string;
  mimeType: "image/png" | "image/jpeg";
  data: string;
};

export const screenshotURL = (image: AssistantScreenshot) =>
  `data:${image.mimeType};base64,${image.data}`;

export async function prepareAssistantScreenshot(
  file: File,
): Promise<AssistantScreenshot> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw Error("Choose a PNG, JPEG or WebP screenshot.");
  if (!file.size || file.size > MAX_LOCAL_SIZE)
    throw Error("Choose a nonempty screenshot no larger than 20 MB.");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error("This screenshot could not be opened.");
  });
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false });
    if (!context)
      throw Error("Screenshot preview is unavailable in this browser.");
    let scale = Math.min(1, IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
    const draw = () => {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.fillStyle = "white";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    };
    const encode = (
      mimeType: AssistantScreenshot["mimeType"],
      quality?: number,
    ) => {
      const url = canvas.toDataURL(mimeType, quality);
      const data = url.slice(url.indexOf(",") + 1);
      if (!data || data.length > MAX_ENCODED_LENGTH) return;
      return {
        id: crypto.randomUUID(),
        name: (file.name || "Screenshot").slice(0, 120),
        mimeType,
        data,
      };
    };
    draw();
    const lossless = encode("image/png");
    if (lossless) return lossless;
    for (let attempt = 0; attempt < 4; attempt++) {
      const jpeg = encode("image/jpeg", 0.85);
      if (jpeg) return jpeg;
      scale *= 0.75;
      draw();
    }
    throw Error("This screenshot is too large to attach.");
  } finally {
    bitmap.close();
  }
}
