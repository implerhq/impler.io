import jwtDecode from 'jwt-decode';
import { CONSTANTS, ROUTES } from '@config';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const cookie = request.cookies.get(CONSTANTS.AUTH_COOKIE_NAME);
  let profileData: IProfileData | null = null;
  if (cookie) {
    try {
      profileData = jwtDecode<IProfileData>(cookie.value.split(' ')[1] as string);
    } catch (error) {
      // a malformed cookie is treated like no cookie
      profileData = null;
    }
  }
  if (!cookie || !profileData) {
    if (
      ![ROUTES.SIGNIN, ROUTES.SIGNUP, ROUTES.REQUEST_FORGOT_PASSWORD].includes(path) &&
      !path.startsWith(ROUTES.RESET_PASSWORD) &&
      !path.startsWith('/auth/invitation')
    ) {
      return NextResponse.redirect(new URL(ROUTES.SIGNIN, request.url));
    } else return;
  }

  if (!profileData.isEmailVerified)
    if (path !== ROUTES.OTP_VERIFY) return NextResponse.redirect(new URL(ROUTES.OTP_VERIFY, request.url));
    else return;
  else if (!profileData.accessToken && !path.includes('invitation'))
    if (path !== ROUTES.SIGNUP_ONBOARDING) return NextResponse.redirect(new URL(ROUTES.SIGNUP_ONBOARDING, request.url));
    else return;
  else if ([ROUTES.SIGNIN, ROUTES.OTP_VERIFY, ROUTES.SIGNUP_ONBOARDING, ROUTES.SIGNUP].includes(path))
    return NextResponse.redirect(new URL(ROUTES.HOME, request.url));
  else if (path == ROUTES.SIGNUP && !cookie) return NextResponse.redirect(new URL(ROUTES.SIGNUP, request.url));
}

// Configuration for matching paths
export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon-light.ico|favicon-dark.ico|images).*)'],
};
