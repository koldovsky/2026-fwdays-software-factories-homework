using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Factory.Module.Workflow.Persistence.Migrations
{
    /// <inheritdoc />
    internal partial class TaskClassification : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "classification",
                schema: "workflow",
                table: "agent_tasks",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<string[]>(
                name: "review_reasons",
                schema: "workflow",
                table: "agent_attempts",
                type: "text[]",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "selection",
                schema: "workflow",
                table: "agent_attempts",
                type: "jsonb",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "classification",
                schema: "workflow",
                table: "agent_tasks");

            migrationBuilder.DropColumn(
                name: "review_reasons",
                schema: "workflow",
                table: "agent_attempts");

            migrationBuilder.DropColumn(
                name: "selection",
                schema: "workflow",
                table: "agent_attempts");
        }
    }
}
