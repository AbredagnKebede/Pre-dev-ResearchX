import { useQuery } from '@tanstack/react-query';
import { getActivity } from '../api/activity';

export const useActivity = (researchId: string | undefined) =>
  useQuery({
    queryKey: ['activity', researchId],
    queryFn: () => getActivity(researchId ?? ''),
    enabled: Boolean(researchId),
  });
