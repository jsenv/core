/* @minVersion 8.1.0 */

export default function _immutableUint8Array(arrayBufferOrNodeBuffer) {
  if ("buffer" in arrayBufferOrNodeBuffer) {
    arrayBufferOrNodeBuffer = arrayBufferOrNodeBuffer.buffer.slice(
      arrayBufferOrNodeBuffer.byteOffset,
      arrayBufferOrNodeBuffer.byteOffset + arrayBufferOrNodeBuffer.byteLength,
    );
  }
  return new Uint8Array(
    arrayBufferOrNodeBuffer.transferToImmutable
      ? arrayBufferOrNodeBuffer.transferToImmutable()
      : arrayBufferOrNodeBuffer,
  );
}
