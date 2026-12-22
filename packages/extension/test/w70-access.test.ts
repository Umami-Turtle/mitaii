import { describe, expect, it } from 'vitest';
import { compareAccess, siteName, YOUTUBE } from '../lib/access.ts';

const none = { had: [], left: [] };
const SITE = '*://video.example/*';

describe('access to a site that was switched off (PLAT-20)', () => {
  it('asks for YouTube whenever it is missing, and for other sites only when they had it', () => {
    expect(compareAccess([YOUTUBE, SITE], [], none).missing).toEqual([YOUTUBE]);
    const { next } = compareAccess([YOUTUBE, SITE], [YOUTUBE, SITE], none);
    expect(compareAccess([YOUTUBE, SITE], [], next).missing).toEqual([YOUTUBE, SITE]);
    expect(compareAccess([YOUTUBE, SITE], [YOUTUBE], none).missing).toEqual([]);
  });

  it('leaves what was left off alone, until it is given and lost again', () => {
    const left = { had: [YOUTUBE], left: [YOUTUBE] };
    expect(compareAccess([YOUTUBE], [], left)).toEqual({ missing: [], next: left });
    const back = compareAccess([YOUTUBE], [YOUTUBE], left);
    expect(back.next.left).toEqual([]);
    expect(compareAccess([YOUTUBE], [], back.next).missing).toEqual([YOUTUBE]);
  });

  it('forgets a site the learner turned off in mitaii', () => {
    expect(compareAccess([YOUTUBE], [YOUTUBE], { had: [YOUTUBE, SITE], left: [SITE] }).next).toEqual({ had: [YOUTUBE], left: [] });
  });

  it('names sites as people do', () => {
    expect(siteName(YOUTUBE)).toBe('youtube.com');
    expect(siteName(SITE)).toBe('video.example');
  });
});
