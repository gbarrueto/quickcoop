import { expect, it } from 'vitest';
import { epicCodeFrom } from '../src/lib/domain/epic-code';

it('takes the Epic code from the whole page, where selecting only the code is hard on a phone', () => {
	const page = `{"redirectUrl":"https://localhost/launcher/authorized?code=other","authorizationCode":"a1b2c3","sid":null}`;
	expect(epicCodeFrom(page)).toBe('a1b2c3');
	expect(epicCodeFrom(' a1b2c3\n')).toBe('a1b2c3');
	// Not signed in: there is no code, so nothing must be sent as if it were one.
	expect(epicCodeFrom('{"authorizationCode":null,"sid":null}')).toBe('');
});
