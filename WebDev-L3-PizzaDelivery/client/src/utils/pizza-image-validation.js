const LOCAL_PIZZA_IMAGE_PATH =
  /^\/images\/pizzas\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:jpe?g|png|webp|avif)$/i

export function isValidPizzaImage(value) {
  if (typeof value !== 'string') return false
  const image = value.trim()
  return /^https?:\/\/.+/i.test(image) || LOCAL_PIZZA_IMAGE_PATH.test(image)
}
