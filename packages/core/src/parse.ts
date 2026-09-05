import { load, type CheerioAPI } from 'cheerio'

export async function parseHtml(res: Response): Promise<CheerioAPI> {
  return load(await res.text())
}
