import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import RouteScroll from './RouteScroll';
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('does not observe null during the account redirect before main exists',()=>{
  const observe=vi.fn();vi.stubGlobal('ResizeObserver',class {observe=observe;disconnect(){};});vi.stubGlobal('scrollTo',vi.fn());
  expect(()=>render(<MemoryRouter><RouteScroll/></MemoryRouter>)).not.toThrow();expect(observe).not.toHaveBeenCalled();
});
