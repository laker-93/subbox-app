import { createWithEqualityFn } from 'zustand/traditional';

export const useStoragePlanStore = createWithEqualityFn<{ opened: boolean }>()(() => ({
    opened: false,
}));

export const openStoragePlan = () => useStoragePlanStore.setState({ opened: true });
export const closeStoragePlan = () => useStoragePlanStore.setState({ opened: false });
