function createSlugFromName(name: string): string {
  return name
    .toString()
    .normalize("NFKC")
    .toLowerCase()
    .trim()
    .replace(/\u0640/g, "")
    .replace(/[\s_]+/g, "-")
    .replace(/[^\p{L}\p{N}-]+/gu, "")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export default createSlugFromName;
