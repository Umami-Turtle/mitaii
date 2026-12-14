/** Opens the welcome page (ONB-01) in a new tab: from the start, at the vocabulary check, or at the beginner path. */
import { browser } from 'wxt/browser';

export function onboardingUrl(step?: 'check' | 'beginner'): string {
  return (browser.runtime.getURL as (path: string) => string)(`/onboarding.html${step ? `?step=${step}` : ''}`);
}

export function openOnboarding(step?: 'check' | 'beginner'): Promise<unknown> {
  return browser.tabs.create({ url: onboardingUrl(step) });
}
