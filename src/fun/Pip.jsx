import { useEffect } from 'react';
import { setPipContext } from './pipBus.js';

/*
  Bridge from the portals to Sparky (mounted once in main.jsx for the whole site):
  tells him who is signed in and which page is open. Renders nothing.
*/
export default function Pip({ role, active }) {
  useEffect(() => { setPipContext({ role, page: active }); }, [role, active]);
  useEffect(() => () => setPipContext({ role: null, page: null }), []);
  return null;
}
