import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import * as billingApi from '../api/billing';
import {
  subscribeSchema,
  updateSubscriptionSchema,
  type SubscribeDto,
  type UpdateSubscriptionDto,
} from '../schemas/billing';

const billingKeys = {
  subscription: ['billing', 'subscription'] as const,
  invoices: ['billing', 'invoices'] as const,
};

export const useSubscribeForm = () =>
  useForm<SubscribeDto>({
    resolver: zodResolver(subscribeSchema),
    defaultValues: { tier: 'premium' },
  });

export const useUpdateSubscriptionForm = () =>
  useForm<UpdateSubscriptionDto>({
    resolver: zodResolver(updateSubscriptionSchema),
    defaultValues: { tier: 'premium' },
  });

export const useSubscription = () =>
  useQuery({ queryKey: billingKeys.subscription, queryFn: billingApi.getSubscription });

export const useInvoices = () =>
  useQuery({ queryKey: billingKeys.invoices, queryFn: billingApi.getInvoices });

export const useSubscribe = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: billingApi.subscribe,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: billingKeys.subscription }),
  });
};

export const useUpdateSubscription = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: billingApi.updateSubscription,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: billingKeys.subscription }),
  });
};

export const useCancelSubscription = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: billingApi.cancelSubscription,
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: billingKeys.subscription }),
  });
};
