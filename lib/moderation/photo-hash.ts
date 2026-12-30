// lib/moderation/photo-hash.ts
// A 64-bit difference hash ("dHash") of a photo: shrink it to 9x8 greyscale
// and record, for each row, whether each pixel is brighter than the next.
// Re-saved, resized or lightly re-compressed copies of a photo come out within
// a few bits of each other, so the database can spot a listing that uses
// another member's photos (record_listing_photo_hashes).
import 'server-only'
import sharp from 'sharp'

/** The hash as a signed 64-bit integer string (Postgres bigint), or null if the image can't be read. */
export async function photoDHash(bytes: Buffer): Promise<string | null> {
  try {
    const pixels = await sharp(bytes)
      .rotate() // respect the phone's orientation flag
      .greyscale()
      .resize(9, 8, { fit: 'fill' })
      .raw()
      .toBuffer()
    let hash = BigInt(0)
    const one = BigInt(1)
    const zero = BigInt(0)
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        hash = (hash << one) | (pixels[y * 9 + x] > pixels[y * 9 + x + 1] ? one : zero)
      }
    }
    return BigInt.asIntN(64, hash).toString()
  } catch {
    return null
  }
}
