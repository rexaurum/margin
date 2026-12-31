import type { Platform } from '@margin/shared';
import { facebook, instagram, threads } from './meta';
import { pinterest, tiktok, youtube } from './video';
import { bluesky, linkedin, x } from './text';
import type { PlatformApi } from './types';

export const APIS: Record<Platform, PlatformApi> = { facebook, instagram, threads, youtube, tiktok, linkedin, x, pinterest, bluesky };
export * from './types';
