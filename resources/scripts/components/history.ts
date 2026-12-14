import { createBrowserHistory } from 'history';

export const history = createBrowserHistory({ basename: '/' });

let currentPathname = history.location.pathname;
let previousPathname: string | undefined;

history.listen(({ pathname }) => {
    if (pathname === currentPathname) return;
    previousPathname = currentPathname;
    currentPathname = pathname;
});

export const getPreviousPathname = () => previousPathname;
