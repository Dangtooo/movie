import { expect, it } from 'vitest';
import { formatTime, youtubeId, safeSource } from './media';
it('only embeds valid YouTube IDs, not arbitrary origins or script URLs',()=>{
  expect(youtubeId('https://www.youtube.com/watch?v=5OxvtkU9Z08')).toBe('5OxvtkU9Z08');
  expect(youtubeId('https://youtu.be/5OxvtkU9Z08')).toBe('5OxvtkU9Z08');
  expect(youtubeId('https://youtube.com.evil.test/watch?v=5OxvtkU9Z08')).toBe('');
  expect(youtubeId('javascript:alert(1)')).toBe('');
  expect(youtubeId('https://youtu.be/not-valid')).toBe('');
});
it('formats observed video time and rejects unsafe player sources',()=>{
  expect(formatTime(3672)).toBe('1:01:12');expect(formatTime(NaN)).toBe('0:00');
  expect(safeSource('javascript:alert(1)')).toBe('');expect(safeSource('')).toBe('');
  expect(safeSource('https://cdn.test/a.m3u8')).toBe('https://cdn.test/a.m3u8');
});
