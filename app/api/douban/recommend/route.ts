import { NextResponse } from 'next/server';

export const runtime = 'edge';

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

interface Subject {
  id: string;
  title: string;
  cover: string;
  rate: string;
  url: string;
  episodes_info?: string;
  is_new?: boolean;
}

interface RexxarItem {
  id: string | number;
  title: string;
  pic?: { normal?: string; large?: string };
  rating?: { value?: number };
  episodes_info?: string;
  is_new?: boolean;
}

/**
 * The legacy movie.douban.com/j/search_subjects endpoint stopped returning
 * TV results. TV tags are mapped to the m.douban.com "rexxar" recent_hot API,
 * which still works. Movies keep using the legacy endpoint.
 */
const TV_TAG_MAP: Record<string, { category: string; type: string }> = {
  热门: { category: 'tv', type: 'tv' },
  国产剧: { category: 'tv', type: 'tv_domestic' },
  美剧: { category: 'tv', type: 'tv_american' },
  日剧: { category: 'tv', type: 'tv_japanese' },
  韩剧: { category: 'tv', type: 'tv_korean' },
  日本动画: { category: 'tv', type: 'tv_animation' },
  动画: { category: 'tv', type: 'tv_animation' },
  纪录片: { category: 'tv', type: 'tv_documentary' },
  综艺: { category: 'show', type: 'show' },
  国内综艺: { category: 'show', type: 'show_domestic' },
  国外综艺: { category: 'show', type: 'show_foreign' },
};

const proxyCover = (cover?: string) =>
  cover ? `/api/douban/image?url=${encodeURIComponent(cover)}` : '';

async function fetchLegacy(type: string, tag: string, pageLimit: string, pageStart: string): Promise<Subject[]> {
  const url = `https://movie.douban.com/j/search_subjects?type=${type}&tag=${encodeURIComponent(tag)}&sort=recommend&page_limit=${pageLimit}&page_start=${pageStart}`;
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Referer: 'https://movie.douban.com/' },
    next: { revalidate: 3600 },
  });
  if (!response.ok) throw new Error(`Douban API returned ${response.status}`);
  const data = await response.json();
  const subjects = Array.isArray(data.subjects) ? data.subjects : [];
  return subjects.map((item: Subject) => ({ ...item, cover: proxyCover(item.cover) }));
}

async function fetchRexxarTv(category: string, type: string, pageLimit: string, pageStart: string): Promise<Subject[]> {
  const url = `https://m.douban.com/rexxar/api/v2/subject/recent_hot/tv?start=${pageStart}&limit=${pageLimit}&category=${category}&type=${type}`;
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Referer: 'https://m.douban.com/tv/' },
    next: { revalidate: 3600 },
  });
  if (!response.ok) throw new Error(`Douban rexxar API returned ${response.status}`);
  const data = await response.json();
  const items = Array.isArray(data.items) ? data.items : [];
  return items.map((item: RexxarItem) => {
    const value = item.rating?.value;
    return {
      id: String(item.id),
      title: item.title,
      cover: proxyCover(item.pic?.normal || item.pic?.large),
      rate: value ? Number(value).toFixed(1) : '',
      url: `https://movie.douban.com/subject/${item.id}/`,
      episodes_info: item.episodes_info || '',
      is_new: !!item.is_new,
    };
  });
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const tag = searchParams.get('tag') || '热门';
  const pageLimit = searchParams.get('page_limit') || '20';
  const pageStart = searchParams.get('page_start') || '0';
  const type = searchParams.get('type') || 'movie'; // movie or tv

  try {
    let subjects: Subject[];

    if (type === 'tv') {
      const mapped = TV_TAG_MAP[tag];
      if (mapped) {
        subjects = await fetchRexxarTv(mapped.category, mapped.type, pageLimit, pageStart);
      } else {
        // Custom tag: try the legacy endpoint, fall back to general hot TV.
        subjects = await fetchLegacy(type, tag, pageLimit, pageStart).catch(() => []);
        if (subjects.length === 0) {
          subjects = await fetchRexxarTv('tv', 'tv', pageLimit, pageStart);
        }
      }
    } else {
      subjects = await fetchLegacy(type, tag, pageLimit, pageStart);
    }

    return NextResponse.json({ subjects });
  } catch (error) {
    console.error('Douban API error:', error);
    return NextResponse.json(
      { subjects: [], error: 'Failed to fetch recommendations' },
      { status: 500 }
    );
  }
}
