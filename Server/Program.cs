using System.Threading.RateLimiting;
using FotoLab;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);
// Allow one 2048px RGBA base (24M encoded), a validated 9M scene and preview.
builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = 36_000_000);
var data = Path.GetFullPath(builder.Configuration["StoragePath"] ?? Path.Combine(builder.Environment.ContentRootPath, "App_Data"));
Directory.CreateDirectory(data);
builder.Services.AddDbContext<StudioDb>(o => o.UseSqlite(new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder
    { DataSource = Path.Combine(data, "studio.db") }.ToString()));
builder.Services.AddDataProtection().PersistKeysToFileSystem(new DirectoryInfo(Path.Combine(data, "keys")));
builder.Services.AddSingleton<PasswordHasher<Member>>();
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(o =>
{
    o.Cookie.Name = "FotoLab.Session";
    o.Cookie.HttpOnly = true;
    o.Cookie.SameSite = SameSiteMode.Strict;
    o.ExpireTimeSpan = TimeSpan.FromDays(7);
    o.Events.OnValidatePrincipal = Accounts.ValidateSession;
    o.Events.OnRedirectToLogin = c => { c.Response.StatusCode = 401; return Task.CompletedTask; };
    o.Events.OnRedirectToAccessDenied = c => { c.Response.StatusCode = 403; return Task.CompletedTask; };
});
builder.Services.AddAuthorization();
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = 429;
    o.AddPolicy("accounts", http => RateLimitPartition.GetFixedWindowLimiter(http.Connection.RemoteIpAddress?.ToString() ?? "local",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 25, Window = TimeSpan.FromMinutes(2) }));
});

var app = builder.Build();
using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<StudioDb>();
    db.Database.EnsureCreated();
    // Earlier releases created Members and Projects with EnsureCreated.
    db.Database.ExecuteSqlRaw("""
        CREATE TABLE IF NOT EXISTS MemberProfiles (
            MemberId INTEGER PRIMARY KEY REFERENCES Members(Id) ON DELETE CASCADE,
            DisplayName TEXT NOT NULL, ExportFormat TEXT NOT NULL, SessionStamp TEXT NOT NULL);
        INSERT OR IGNORE INTO MemberProfiles (MemberId, DisplayName, ExportFormat, SessionStamp)
        SELECT Id, '', 'png', '' FROM Members;
        """);
}

app.UseDefaultFiles();
app.UseStaticFiles();
app.Use(async (ctx, next) =>
{
    if (ctx.Request.Path.StartsWithSegments("/api"))
    {
        ctx.Response.Headers.CacheControl = "no-store";
        if (!HttpMethods.IsGet(ctx.Request.Method) && ctx.Request.Headers["X-FotoLab"] != "studio")
        {
            ctx.Response.StatusCode = 403;
            return;
        }
    }
    await next();
});
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.MapAccounts();
app.MapProjects();
app.MapFallback("/api/{**path}", () => Results.NotFound());
app.MapFallbackToFile("index.html");
app.Run();
