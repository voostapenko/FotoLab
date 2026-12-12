using System.Net.Mail;
using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace FotoLab;

public sealed record Credentials(string? Email, string? Password);

public sealed record ProfileInput(string? DisplayName, string? ExportFormat);
public sealed record EmailInput(string? Email, string? CurrentPassword);
public sealed record PasswordInput(string? CurrentPassword, string? NewPassword);

public static class Accounts
{
    public static void MapAccounts(this WebApplication app)
    {
        var group = app.MapGroup("/api/account");
        group.MapGet("/me", async (ClaimsPrincipal user, StudioDb db) =>
            user.Identity?.IsAuthenticated == true ? ProfileResult(await Current(db, user)) : Results.Ok(new { email = (string?)null }));
        group.MapPut("/profile", UpdateProfile).RequireAuthorization();
        group.MapPut("/email", ChangeEmail).RequireAuthorization().RequireRateLimiting("accounts");
        group.MapPut("/password", ChangePassword).RequireAuthorization().RequireRateLimiting("accounts");
        group.MapPost("/register", Register).RequireRateLimiting("accounts");
        group.MapPost("/login", Login).RequireRateLimiting("accounts");
        group.MapPost("/logout", async (HttpContext http) =>
        {
            await http.SignOutAsync();
            return Results.NoContent();
        });
    }

    private static async Task<IResult> Register(Credentials input, StudioDb db, PasswordHasher<Member> hasher, HttpContext http)
    {
        var email = input.Email?.Trim().ToLowerInvariant();
        if (email is null || email.Length > 254 || !MailAddress.TryCreate(email, out var parsed)
            || parsed.Address != email || input.Password is not { Length: >= 8 and <= 128 })
            return Results.BadRequest(new { error = "Введіть email і пароль довжиною від 8 до 128 символів." });

        var member = new Member { Email = email, PasswordHash = "", Profile = new MemberProfile() };
        member.PasswordHash = hasher.HashPassword(member, input.Password);
        db.Members.Add(member);
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateException ex) when (ex.InnerException is Microsoft.Data.Sqlite.SqliteException { SqliteExtendedErrorCode: 2067 })
        {
            return Results.Conflict(new { error = "Цей email уже зареєстровано." });
        }
        return await SignIn(http, member);
    }

    private static async Task<IResult> Login(Credentials input, StudioDb db, PasswordHasher<Member> hasher, HttpContext http)
    {
        if (input.Password is not { Length: > 0 and <= 128 } || input.Email is not { Length: > 0 and <= 254 })
            return Results.Unauthorized();
        var email = input.Email.Trim().ToLowerInvariant();
        var member = await db.Members.Include(x => x.Profile).SingleOrDefaultAsync(x => x.Email == email);
        if (member is null || hasher.VerifyHashedPassword(member, member.PasswordHash, input.Password) == PasswordVerificationResult.Failed)
            return Results.Unauthorized();
        return await SignIn(http, member);
    }

    private static IResult ProfileResult(Member m) => Results.Ok(new { m.Email, m.Profile.DisplayName, m.Profile.ExportFormat });

    private static Task<Member> Current(StudioDb db, ClaimsPrincipal user)
    {
        int id = int.Parse(user.FindFirstValue(ClaimTypes.NameIdentifier)!);
        return db.Members.Include(m => m.Profile).SingleAsync(m => m.Id == id);
    }

    public static async Task ValidateSession(CookieValidatePrincipalContext context)
    {
        var user = context.Principal!;
        var db = context.HttpContext.RequestServices.GetRequiredService<StudioDb>();
        if (int.TryParse(user.FindFirstValue(ClaimTypes.NameIdentifier), out var id))
        {
            var stamp = await db.Members.Where(m => m.Id == id).Select(m => m.Profile.SessionStamp).SingleOrDefaultAsync();
            if (stamp != null && stamp == (user.FindFirstValue("studio-session") ?? "")) return;
        }
        context.RejectPrincipal();
        await context.HttpContext.SignOutAsync();
    }

    private static async Task<IResult> UpdateProfile(ProfileInput data, StudioDb db, ClaimsPrincipal user)
    {
        var name = data.DisplayName?.Trim();
        if (name is not { Length: > 0 and <= 60 } || name.Any(char.IsControl) || data.ExportFormat is not ("png" or "jpeg"))
            return Results.BadRequest(new { error = "Вкажіть ім’я (1–60 символів) і формат PNG або JPEG." });
        var member = await Current(db, user);
        member.Profile.DisplayName = name;
        member.Profile.ExportFormat = data.ExportFormat;
        await db.SaveChangesAsync();
        return ProfileResult(member);
    }

    private static bool PasswordMatches(PasswordHasher<Member> hasher, Member member, string? password) =>
        password is { Length: > 0 and <= 128 } && hasher.VerifyHashedPassword(member, member.PasswordHash, password) != PasswordVerificationResult.Failed;

    private static async Task<IResult> ChangeEmail(EmailInput data, StudioDb db, HttpContext http, PasswordHasher<Member> hasher)
    {
        var email = data.Email?.Trim().ToLowerInvariant();
        if (email is null || email.Length > 254 || !MailAddress.TryCreate(email, out var parsed) || parsed.Address != email)
            return Results.BadRequest(new { error = "Перевірте адресу електронної пошти." });
        var member = await Current(db, http.User);
        if (!PasswordMatches(hasher, member, data.CurrentPassword))
            return Results.BadRequest(new { error = "Поточний пароль введено неправильно." });
        if (member.Email == email) return ProfileResult(member);
        member.Email = email;
        return await RenewSession(db, http, member);
    }

    private static async Task<IResult> ChangePassword(PasswordInput data, StudioDb db, HttpContext http, PasswordHasher<Member> hasher)
    {
        if (data.NewPassword is not { Length: >= 8 and <= 128 } || data.NewPassword == data.CurrentPassword)
            return Results.BadRequest(new { error = "Новий пароль має відрізнятися від поточного й містити від 8 до 128 символів." });
        var member = await Current(db, http.User);
        if (!PasswordMatches(hasher, member, data.CurrentPassword))
            return Results.BadRequest(new { error = "Поточний пароль введено неправильно." });
        member.PasswordHash = hasher.HashPassword(member, data.NewPassword);
        return await RenewSession(db, http, member);
    }

    private static async Task<IResult> RenewSession(StudioDb db, HttpContext http, Member member)
    {
        member.Profile.SessionStamp = Guid.NewGuid().ToString("N");
        try { await db.SaveChangesAsync(); }
        catch (DbUpdateConcurrencyException) { return Results.Conflict(new { error = "Дані акаунта змінилися. Увійдіть повторно." }); }
        catch (DbUpdateException ex) when (ex.InnerException is Microsoft.Data.Sqlite.SqliteException { SqliteExtendedErrorCode: 2067 })
        { return Results.Conflict(new { error = "Цей email уже зареєстровано." }); }
        return await SignIn(http, member);
    }

    private static async Task<IResult> SignIn(HttpContext http, Member member)
    {
        var identity = new ClaimsIdentity(new[] { new Claim(ClaimTypes.NameIdentifier, member.Id.ToString()),
            new Claim(ClaimTypes.Name, member.Email), new Claim("studio-session", member.Profile.SessionStamp) }, CookieAuthenticationDefaults.AuthenticationScheme);
        await http.SignInAsync(new ClaimsPrincipal(identity), new AuthenticationProperties { IsPersistent = true });
        return ProfileResult(member);
    }
}
