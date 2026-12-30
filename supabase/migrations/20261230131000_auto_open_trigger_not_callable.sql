-- The store auto-open function runs as a trigger. It must not be callable over the API by a signed-in user.
revoke all on function public.provider_auto_open_on_first_product() from public, anon, authenticated;
