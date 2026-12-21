export function artifactIdFromLink(link: string): string | undefined {
  return /^https:\/\/claude\.ai\/(?:code\/)?artifacts?\/(?:public\/)?([\w-]+)\/?(?:[?#].*)?$/.exec(
    link,
  )?.[1];
}
