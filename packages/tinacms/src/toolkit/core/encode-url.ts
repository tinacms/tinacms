export const encodeUrlIfNeeded = (url: string) => {
  if (url) {
    try {
      return new URL(url).toString();
    } catch (e) {
      // If URL parsing fails, return the original URL
      return url;
    }
  } else {
    return url;
  }
};
