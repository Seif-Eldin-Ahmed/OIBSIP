const vercelBlob = require("@vercel/blob");

const MAX_PIZZA_IMAGE_BYTES = 5 * 1024 * 1024;
const PIZZA_IMAGE_PREFIX = "pizza-images/";
const IMAGE_TYPES_BY_EXTENSION = Object.freeze({
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
});
const PIZZA_IMAGE_PATH = /^pizza-images\/[A-Za-z0-9][A-Za-z0-9._-]{0,100}\.(?:jpe?g|png|webp)$/i;

class InvalidPizzaImageError extends Error {}

function contentTypeForPizzaImagePath(pathname) {
  if (typeof pathname !== "string" || !PIZZA_IMAGE_PATH.test(pathname) || pathname.includes("..")) return null;
  const extension = pathname.slice(pathname.lastIndexOf(".") + 1).toLowerCase();
  return IMAGE_TYPES_BY_EXTENSION[extension] || null;
}

function isPizzaBlobUrlCandidate(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    if (url.search || url.hash) return false;
    if (!/^[a-z0-9-]+\.public\.blob\.vercel-storage\.com$/i.test(url.hostname)) return false;
    const pathname = decodeURIComponent(url.pathname).replace(/^\//, "");
    return PIZZA_IMAGE_PATH.test(pathname) && !pathname.includes("..");
  } catch {
    return false;
  }
}

function matchesImageSignature(bytes, contentType) {
  if (contentType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (contentType === "image/png") return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (contentType === "image/webp") return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  return false;
}

async function inspectPizzaBlob(url) {
  if (!isPizzaBlobUrlCandidate(url)) throw new InvalidPizzaImageError("Image URL is outside the pizza image store path");
  const metadata = await vercelBlob.head(url);
  const candidatePath = decodeURIComponent(new URL(url).pathname).replace(/^\//, "");
  const pathname = metadata.pathname;
  if (pathname !== candidatePath) throw new InvalidPizzaImageError("Blob path does not match the pizza image URL");
  const expectedContentType = contentTypeForPizzaImagePath(pathname);
  if (!expectedContentType || metadata.size > MAX_PIZZA_IMAGE_BYTES || metadata.size < 12) {
    throw new InvalidPizzaImageError("Image does not meet pizza image size or path requirements");
  }
  if (String(metadata.contentType).toLowerCase() !== expectedContentType) {
    throw new InvalidPizzaImageError("Image content type does not match its file extension");
  }

  const response = await fetch(url, { headers: { Range: "bytes=0-15" } });
  if (!response.ok) {
    if (response.status >= 400 && response.status < 500) throw new InvalidPizzaImageError("Could not inspect uploaded image");
    throw new Error("Image inspection service is temporarily unavailable");
  }
  const signature = Buffer.from(await response.arrayBuffer()).subarray(0, 16);
  if (!matchesImageSignature(signature, expectedContentType)) {
    throw new InvalidPizzaImageError("Uploaded file is not a supported image");
  }
  return { ...metadata, contentType: expectedContentType };
}

async function deletePizzaBlobIfUnreferenced(url, Pizza) {
  if (!isPizzaBlobUrlCandidate(url)) return false;
  try {
    const query = { image: url };
    if (await Pizza.exists(query)) return false;
    const metadata = await vercelBlob.head(url);
    const candidatePath = decodeURIComponent(new URL(url).pathname).replace(/^\//, "");
    if (metadata.pathname !== candidatePath || !contentTypeForPizzaImagePath(metadata.pathname)) return false;
    await vercelBlob.del(url);
    return true;
  } catch (error) {
    // Blob cleanup is best effort after the database mutation has succeeded.
    console.error("Pizza image cleanup failed; the pizza record remains saved.", error?.name || "BlobError");
    return false;
  }
}

module.exports = {
  IMAGE_TYPES_BY_EXTENSION,
  MAX_PIZZA_IMAGE_BYTES,
  PIZZA_IMAGE_PREFIX,
  contentTypeForPizzaImagePath,
  deletePizzaBlobIfUnreferenced,
  inspectPizzaBlob,
  isPizzaBlobUrlCandidate,
  InvalidPizzaImageError,
  matchesImageSignature,
};
