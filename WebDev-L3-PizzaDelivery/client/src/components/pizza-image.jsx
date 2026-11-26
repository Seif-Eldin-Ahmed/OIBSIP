import { useState } from 'react'
import { isValidPizzaImage } from '../utils/pizza-image-validation.js'

const optimizedPizzaPngPath =
  /^\/images\/pizzas\/(bbq-chicken|chicken-ranch|four-cheese|margherita|pepperoni)\.png$/i

export function PizzaImage({ src, alt, className = '', children }) {
  const [failedSource, setFailedSource] = useState('')
  const imageSrc = typeof src === 'string' ? src.trim() : ''
  const resolvedImageSrc = imageSrc.replace(optimizedPizzaPngPath, '/images/pizzas/$1.webp')
  const hasImage = isValidPizzaImage(resolvedImageSrc) && failedSource !== resolvedImageSrc

  return (
    <div className={`pizza-image-frame ${className}`.trim()}>
      {hasImage ? (
        <img
          className="pizza-image-element"
          src={resolvedImageSrc}
          alt={alt}
          loading="lazy"
          decoding="async"
          onError={() => setFailedSource(resolvedImageSrc)}
        />
      ) : (
        <div className="pizza-image-fallback" role="img" aria-label={alt}>
          <span aria-hidden="true">🍕</span>
          <small>Image unavailable</small>
        </div>
      )}
      {children}
    </div>
  )
}
