using Factory.Infrastructure.Local;
using Factory.Infrastructure.Persistence;
using Factory.Module.Verification.Contracts;
using Factory.Module.Verification.Features;
using Factory.Module.Verification.Persistence;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Factory.Module.Verification;

public static class VerificationModule
{
    public static IServiceCollection AddVerification(this IServiceCollection services, string? connectionString)
    {
        // Off unless the host registered its own before this.
        services.TryAddSingleton(TaskUsers.Off);
        return services.AddFactoryDbContext<VerificationDbContext>(connectionString, VerificationDbContext.Schema)
            .AddSingleton<ISyntheticCheck, SyntheticCheck>()
            .AddSingleton<ProjectCheck>()
            .AddSingleton<ICommitCheck>(services => services.GetRequiredService<ProjectCheck>())
            .AddScoped<ICandidateVerifier, CandidateVerifier>();
    }
}
