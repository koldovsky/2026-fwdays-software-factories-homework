using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Factory.Module.Workflow.Persistence.Migrations
{
    /// <inheritdoc />
    internal partial class TaskIntegration : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "merged_sha",
                schema: "workflow",
                table: "agent_tasks",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "merge_of",
                schema: "workflow",
                table: "agent_attempts",
                type: "text",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "merged_sha",
                schema: "workflow",
                table: "agent_tasks");

            migrationBuilder.DropColumn(
                name: "merge_of",
                schema: "workflow",
                table: "agent_attempts");
        }
    }
}
