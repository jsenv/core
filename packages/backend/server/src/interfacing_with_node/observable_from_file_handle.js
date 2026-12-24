export const isFileHandle = (value) => {
  return value && value.constructor && value.constructor.name === "FileHandle";
};

export const fileHandleToReadableStream = (fileHandle) => {
  return fileHandle.createReadStream();
};
