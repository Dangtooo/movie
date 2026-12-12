import {useApi} from './api';
import {liveQuery} from './liveCatalog';

export function useLive(path){return useApi(path,0,liveQuery);}
