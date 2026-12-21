export function AuthorAvatar({ username, avatar, size = "h-9 w-9" }: { username: string; avatar: string | null; size?: string }) {
  if (avatar) {
    // eslint-disable-next-line @next/next/no-img-element -- user-uploaded avatar path already used by the existing community UI.
    return <img src={avatar} alt="" className={`${size} rounded-full object-cover`} />;
  }
  return (
    <span className={`flex ${size} items-center justify-center rounded-full bg-gradient-to-br from-neon to-vio text-xs font-black text-void`}>
      {username.slice(0, 1).toUpperCase()}
    </span>
  );
}
