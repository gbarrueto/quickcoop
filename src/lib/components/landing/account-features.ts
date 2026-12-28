import EyeOff from '~icons/ph/eye-slash-fill';
import House from '~icons/ph/house-fill';
import MonitorSmartphone from '~icons/ph/devices-fill';
import UserPlus from '~icons/ph/user-plus-fill';
import * as m from '$lib/paraglide/messages.js';

/** What an account adds to using the app without one. */
export const ACCOUNT_FEATURES = [
	{ icon: MonitorSmartphone, label: m.landing_feature_devices },
	{ icon: House, label: m.landing_feature_family },
	{ icon: UserPlus, label: m.landing_feature_second },
	{ icon: EyeOff, label: m.landing_feature_hidden }
];
