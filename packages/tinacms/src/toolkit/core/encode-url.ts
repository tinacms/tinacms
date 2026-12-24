export const encodeUrlIfNeeded = (url: string) => {
  if (url) {
    try {
      return new URL(url).toString();
    } catch (e) {
      return url;
    }
  } else {
    return url;
  }
};
