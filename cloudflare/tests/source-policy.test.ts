import {it,expect} from 'vitest';
import {detailCooldown} from '../src/source-policy';
const at=Date.parse('2026-12-12T10:00:00Z'),updated=new Date(at);
it('caps only legacy transient default cooldown, not real blocks or explicit long waits',()=>{
  const until=new Date(at+21600000).toISOString();
  expect(detailCooldown({last_error_status:503,cooldown_until:until},updated)).toBe(at+300000);
  expect(detailCooldown({last_error_status:403,cooldown_until:until},updated)).toBe(at+21600000);
  expect(detailCooldown({last_error_status:429,cooldown_until:until,policy_version:2},updated)).toBe(at+600000);
  expect(detailCooldown({last_error_status:429,cooldown_until:until,policy_version:3,last_retry_after_seconds:21600},updated)).toBe(at+21600000);
  expect(detailCooldown({last_error_status:503,policy_version:2,cooldown_until:until},updated)).toBe(at+21600000);
  expect(detailCooldown({last_error_status:503,cooldown_until:new Date(at+30000000).toISOString()},updated)).toBe(at+30000000);
  expect(detailCooldown({cooldown_until:until},updated)).toBe(at+21600000);
});
