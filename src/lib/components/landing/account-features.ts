import EyeOff from '@lucide/svelte/icons/eye-off';
import House from '@lucide/svelte/icons/house';
import MonitorSmartphone from '@lucide/svelte/icons/monitor-smartphone';
import UserPlus from '@lucide/svelte/icons/user-plus';
import * as m from '$lib/paraglide/messages.js';

/** What an account adds to using the app without one. */
export const ACCOUNT_FEATURES = [
	{ icon: MonitorSmartphone, label: m.landing_feature_devices },
	{ icon: House, label: m.landing_feature_family },
	{ icon: UserPlus, label: m.landing_feature_second },
	{ icon: EyeOff, label: m.landing_feature_hidden }
];
